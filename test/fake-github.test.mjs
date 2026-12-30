// scripts/integration/fake-github.mjs: the fake GitHub of an integration run,
// which answers as github.com, codeload.github.com, api.github.com and
// uploads.github.com inside the sealed network.
//
// Covered here, against real bare repositories and the real git, through an
// in-process HTTPS server with a certificate from the run's own test
// authority: a clone over smart HTTP (protocol v2, with and without `.git` in
// the URL) and a request with a gzip body; the status git http-backend gives
// passed on; a push landing in the bare
// repository and recorded in the state's pushes, a deletion recorded with
// the zero sha, a refused push not recorded, and a push git fails after it
// moved the refs recorded all the same (and answered 500); a repository that is not
// there (404, not-found); the codeload tarball of a branch, a tag and a commit,
// unpacking to the commit's tree under the directory codeload names, its
// headers for a HEAD, and a ref that is not there (404); a release download of
// a published release the state holds served from it (its bytes, its headers
// for a HEAD, a 404 for an asset it lacks), and any other forwarded to the
// package proxy with its path, method and Host unchanged and its answer
// passed back, and a proxy that cannot be reached (502); the two API routes actions/checkout asks
// before it clones (the repository, with its default branch from the bare
// repository's HEAD, and its hash algorithm), and a repository the API does
// not know, which fake-github-api.mjs answers mounted here (its own routes
// are covered in test/fake-github-api.test.mjs); everything else on every host, and an unknown host, a 501 logged
// as undeclared; GET /__state; git failing (500, logged as an error, with the
// reason). Then every way out of main (usage errors, an unreadable
// certificate, a seed it cannot read, a port it cannot bind, a clean stop,
// a seeded state), and the program run as a
// program and stopped with SIGTERM. Nothing climbs out of the repositories:
// `..`, `%2e%2e` and absolute paths in the owner, the repository and the
// path, on every host, for reading and for pushing, a GraphQL request's
// owner and name, which no route pattern checks, and a release download
// whose dot segments the forwarding URL would resolve (hasDotSegment). A
// push without credentials (a 401 Basic challenge, logged as denied, nothing
// landing) beside an anonymous clone, a push deleting the default branch,
// GraphQL owner and name that are not strings, the codeload directory of a
// tag, a branch and a commit, and a log that cannot be written. Permissions:
// actContainerName against a real run's container names; jobOf (a job's
// container, another act container, a container that is not a job, the
// loopback, an address recorded late, never or marked gone); a push without
// contents: write, and one changing .github/workflows/ without workflows:
// write, refused 403 as forbidden with its refs put back, judged against the
// default branch's tip as it was before the push (a new tag at an older
// commit, two new refs at once, the default branch and a new branch removing
// a workflow, an orphan branch, a default branch with no commit); and main's
// --permissions and --addresses, and the seed's app.
import assert from 'node:assert/strict';
import { execFile, execFileSync, spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import https from 'node:https';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { gzipSync } from 'node:zlib';
import { initialState, untaggedName } from '../scripts/integration/fake-github-api.mjs';
import { USAGE, ZERO_SHA, actContainerName, createFakeGitHub, hasDotSegment, jobOf, main, pushedRefs } from '../scripts/integration/fake-github.mjs';
import { createAuthority } from '../scripts/integration/fake-github-api.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = path.join(ROOT, 'scripts/integration/fake-github.mjs');
const TEST_CA = path.join(ROOT, 'scripts/integration/test-ca.sh');

const scratch = mkdtempSync(path.join(tmpdir(), 'fake-github-'));
after(() => rmSync(scratch, { recursive: true, force: true }));

const HOSTS = ['github.com', 'api.github.com', 'codeload.github.com', 'uploads.github.com'];
const caDir = path.join(scratch, 'ca');
let tlsFiles;
let caFile;

/** Git with a fixed identity, in DIR, quietly; returns its output, trimmed. */
function git(dir, ...args) {
  return execFileSync('git', ['-C', dir, '-c', 'user.name=test', '-c', 'user.email=test@example.invalid', ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

/**
 * A bare repository OWNER/NAME under REPOS, whose BRANCH (its HEAD) holds one
 * commit with FILES; resolves to that commit.
 */
function bareRepository(repos, owner, name, { branch = 'main', files = { 'README.md': 'hello\n' } } = {}) {
  const work = mkdtempSync(path.join(scratch, 'work-'));
  execFileSync('git', ['init', '-q', `--initial-branch=${branch}`, work]);
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(work, file)), { recursive: true });
    writeFileSync(path.join(work, file), text);
  }
  git(work, 'add', '-A');
  git(work, 'commit', '-q', '-m', 'first');
  const bare = path.join(repos, owner, `${name}.git`);
  execFileSync('git', ['clone', '-q', '--bare', work, bare]);
  return git(bare, 'rev-parse', 'HEAD');
}

/** The JSON lines in FILE, parsed. */
function lines(file) {
  return readFileSync(file, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line));
}

/** A writable stream stand-in that keeps what was written. */
function sink() {
  return { text: '', write(chunk) { this.text += chunk; } };
}

/** Poll until CHECK returns true, for at most 10 s. */
async function until(check, what) {
  const deadline = Date.now() + 10_000;
  while (!check()) {
    if (Date.now() > deadline) assert.fail(`gave up waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

/** A fresh directory of repositories, with x/y in it. */
let made = 0;
function repositories() {
  made += 1;
  const repos = path.join(scratch, `repos-${made}`);
  const commit = bareRepository(repos, 'x', 'y', { files: { 'README.md': 'hello\n', 'src/a.txt': 'a\n' } });
  return { repos, commit };
}

/**
 * The fake GitHub over HTTPS on loopback, with the test authority's server
 * certificate, logging into an array. OPTIONS go to createFakeGitHub.
 */
async function fake(options) {
  const entries = [];
  const state = initialState();
  const handler = createFakeGitHub({ log: (entry) => entries.push(entry), state, proxyCa: tlsFiles.ca, ...options });
  const server = https.createServer({ cert: tlsFiles.cert, key: tlsFiles.key }, handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const close = () => new Promise((resolve) => { server.closeAllConnections(); server.close(() => resolve()); });
  return { port: server.address().port, entries, state, close };
}

/** The credentials a request carries unless it names its own: act's GITHUB_TOKEN, as gh sends it. */
const TOKEN = 'token integration-fake-token';

/** The header actions/checkout persists for git: `basic` of `x-access-token:<token>`. */
const CHECKOUT_HEADER = `AUTHORIZATION: basic ${Buffer.from('x-access-token:integration-fake-token').toString('base64')}`;

/**
 * Send a request to PORT as HOST asks for it, over TLS (SERVERNAME, by default
 * HOST, is the name the certificate is checked against), with TOKEN unless
 * HEADERS gives its own authorization; resolves to `{ status, headers, body }`,
 * or `{ error }` when the connection breaks.
 */
function send(port, host, target, { method = 'GET', headers = {}, body, servername = host } = {}) {
  return new Promise((resolve) => {
    const request = https.request(
      { host: '127.0.0.1', port, path: target, method, headers: { host, authorization: TOKEN, ...headers }, agent: false, ca: tlsFiles.ca, servername },
      (response) => {
        const chunks = [];
        response.on('data', (chunk) => chunks.push(chunk));
        response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, body: Buffer.concat(chunks) }));
      },
    );
    request.on('error', (error) => resolve({ error }));
    request.end(body);
  });
}

/**
 * Git as a client of the fake on PORT, with the credentials actions/checkout
 * persists: github.com resolves to it, and the test authority is trusted.
 * Asynchronous, since the fake answers in this process.
 */
function client(port, dir, ...args) {
  return anonymousClient(port, dir, '-c', `http.extraheader=${CHECKOUT_HEADER}`, ...args);
}

/** client, without the credentials actions/checkout persists. */
function anonymousClient(port, dir, ...args) {
  return promisify(execFile)('git', ['-c', `http.curloptResolve=github.com:${port}:127.0.0.1`, '-C', dir, ...args], {
    encoding: 'utf8',
    env: { ...process.env, GIT_SSL_CAINFO: caFile, GIT_TERMINAL_PROMPT: '0' },
  });
}

/** A git that runs the real one, except that ARGUMENT as its first argument fails. */
function failingGit(argument) {
  const file = path.join(scratch, `git-failing-${argument}`);
  writeFileSync(file, `#!/bin/sh\n[ "$1" = "${argument}" ] && { echo "${argument} broke" >&2; exit 3; }\nexec git "$@"\n`);
  chmodSync(file, 0o755);
  return file;
}

before(() => {
  execFileSync('bash', [TEST_CA, caDir, ...HOSTS], { stdio: 'pipe' });
  caFile = path.join(caDir, 'ca.pem');
  tlsFiles = {
    ca: readFileSync(caFile),
    cert: readFileSync(path.join(caDir, 'server.pem')),
    key: readFileSync(path.join(caDir, 'server-key.pem')),
  };
});

test('git clones a repository over smart HTTP, with protocol v2 and with or without .git in the URL', async () => {
  const { repos, commit } = repositories();
  const github = await fake({ reposDir: repos, proxyUrl: 'https://127.0.0.1:9' });
  const into = mkdtempSync(path.join(scratch, 'clone-'));
  await client(github.port, into, '-c', 'protocol.version=2', 'clone', '-q', `https://github.com:${github.port}/x/y`, 'plain');
  await client(github.port, into, 'clone', '-q', '--depth=1', `https://github.com:${github.port}/x/y.git`, 'suffixed');
  await github.close();
  for (const clone of ['plain', 'suffixed']) {
    assert.equal(git(path.join(into, clone), 'rev-parse', 'HEAD'), commit, clone);
    assert.equal(readFileSync(path.join(into, clone, 'src/a.txt'), 'utf8'), 'a\n', clone);
  }
  assert.deepEqual(
    [...new Set(github.entries.map((entry) => `${entry.method} ${entry.host}${entry.path.replace(/\?.*/, '')} ${entry.status} ${entry.outcome}`))].sort(),
    [
      'GET github.com/x/y.git/info/refs 200 served',
      'GET github.com/x/y/info/refs 200 served',
      'POST github.com/x/y.git/git-upload-pack 200 served',
      'POST github.com/x/y/git-upload-pack 200 served',
    ],
  );
  assert.ok(github.entries.every((entry) => entry.service === 'github'));
});

test('a request with a gzip body is read, and the Git-Protocol header reaches git as GIT_PROTOCOL', async () => {
  const { repos, commit } = repositories();
  const github = await fake({ reposDir: repos, proxyUrl: 'https://127.0.0.1:9' });
  const request = '0014command=ls-refs\n00010009peel\n0000';
  const answer = await send(github.port, 'github.com', '/x/y.git/git-upload-pack', {
    method: 'POST',
    headers: {
      'content-type': 'application/x-git-upload-pack-request',
      'content-encoding': 'gzip',
      'git-protocol': 'version=2',
    },
    body: gzipSync(request),
  });
  await github.close();
  assert.equal(answer.status, 200, JSON.stringify(github.entries));
  assert.equal(answer.headers['content-type'], 'application/x-git-upload-pack-result');
  assert.match(answer.body.toString(), new RegExp(`${commit} refs/heads/main`));
});

test('the status git http-backend gives is passed on: a GET of git-upload-pack, which wants a POST', async () => {
  const { repos } = repositories();
  const github = await fake({ reposDir: repos, proxyUrl: 'https://127.0.0.1:9' });
  const answer = await send(github.port, 'github.com', '/x/y/git-upload-pack');
  await github.close();
  assert.equal(answer.status, 400);
  assert.deepEqual(github.entries.map((entry) => [entry.path, entry.status, entry.outcome]), [['/x/y/git-upload-pack', 400, 'served']]);
});

test('a push lands in the bare repository and is recorded; a deletion is recorded with the zero sha; a refused push is not', async () => {
  const { repos, commit } = repositories();
  const github = await fake({ reposDir: repos, proxyUrl: 'https://127.0.0.1:9' });
  const into = mkdtempSync(path.join(scratch, 'push-'));
  const url = `https://github.com:${github.port}/x/y`;
  await client(github.port, into, 'clone', '-q', url, 'work');
  const work = path.join(into, 'work');
  writeFileSync(path.join(work, 'b.txt'), 'b\n');
  git(work, 'add', 'b.txt');
  git(work, 'commit', '-q', '-m', 'second');
  const pushed = git(work, 'rev-parse', 'HEAD');
  await client(github.port, work, 'push', '-q', 'origin', 'HEAD:refs/heads/main', 'HEAD:refs/heads/topic');
  await client(github.port, work, 'push', '-q', 'origin', ':refs/heads/topic');
  // The server refuses this one: its pre-receive hook says no.
  const hook = path.join(repos, 'x/y.git/hooks/pre-receive');
  writeFileSync(hook, '#!/bin/sh\necho "refused by the test" >&2\nexit 1\n');
  chmodSync(hook, 0o755);
  git(work, 'reset', '-q', '--hard', commit);
  git(work, 'commit', '-q', '--allow-empty', '-m', 'diverged');
  await assert.rejects(client(github.port, work, 'push', '--force', 'origin', 'HEAD:refs/heads/main'), /refused by the test/);
  const state = await send(github.port, 'github.com', '/__state');
  await github.close();
  assert.equal(git(path.join(repos, 'x/y.git'), 'rev-parse', 'main'), pushed);
  assert.deepEqual(github.state.pushes, [
    { repository: 'x/y', ref: 'refs/heads/main', sha: pushed },
    { repository: 'x/y', ref: 'refs/heads/topic', sha: pushed },
    { repository: 'x/y', ref: 'refs/heads/topic', sha: ZERO_SHA },
  ]);
  assert.deepEqual(JSON.parse(state.body.toString()), github.state);
  assert.ok(github.entries.some((entry) => entry.path === '/x/y/git-receive-pack' && entry.outcome === 'served'));
});

test('a push git fails after it has moved the refs is answered 500 and still recorded, so the pushes say what the repository holds', async () => {
  const { repos } = repositories();
  // A git whose receive-pack does its work, then fails: refs moved, answer lost.
  const lateFailure = path.join(scratch, 'git-fails-after-receive');
  writeFileSync(lateFailure, '#!/bin/sh\ncase "$1 $REQUEST_METHOD $PATH_INFO" in\n"http-backend POST "*/git-receive-pack) git "$@"; echo "failed after the refs moved" >&2; exit 3 ;;\nesac\nexec git "$@"\n');
  chmodSync(lateFailure, 0o755);
  const reader = await fake({ reposDir: repos, proxyUrl: 'https://127.0.0.1:9' });
  const into = mkdtempSync(path.join(scratch, 'late-'));
  await client(reader.port, into, 'clone', '-q', `https://github.com:${reader.port}/x/y`, 'work');
  await reader.close();
  const work = path.join(into, 'work');
  git(work, 'commit', '-q', '--allow-empty', '-m', 'second');
  const pushed = git(work, 'rev-parse', 'HEAD');
  const github = await fake({ reposDir: repos, proxyUrl: 'https://127.0.0.1:9', git: lateFailure });
  await assert.rejects(client(github.port, work, 'push', '-q', `https://github.com:${github.port}/x/y`, 'HEAD:refs/heads/main', 'HEAD:refs/heads/late'));
  await github.close();
  assert.equal(git(path.join(repos, 'x/y.git'), 'rev-parse', 'refs/heads/late'), pushed, 'git moved the refs');
  assert.deepEqual(github.state.pushes, [
    { repository: 'x/y', ref: 'refs/heads/main', sha: pushed },
    { repository: 'x/y', ref: 'refs/heads/late', sha: pushed },
  ]);
  const failed = github.entries.find((entry) => entry.path === '/x/y/git-receive-pack');
  assert.deepEqual([failed.status, failed.outcome], [500, 'error']);
  assert.match(failed.reason, /failed after the refs moved/);
});

test('pushedRefs reads the commands of a receive-pack request and stops at the flush or at anything that is not one', () => {
  const pkt = (text) => `${(text.length + 4).toString(16).padStart(4, '0')}${text}`;
  const a = 'a'.repeat(40);
  const b = 'b'.repeat(40);
  const body = Buffer.from(
    pkt(`shallow ${a}\n`) + pkt(`${a} ${b} refs/heads/main\0report-status side-band-64k\n`) + pkt(`${ZERO_SHA} ${a} refs/tags/v1\n`) + '0000PACK',
  );
  assert.deepEqual(pushedRefs(body), [
    { ref: 'refs/heads/main', sha: b, old: a },
    { ref: 'refs/tags/v1', sha: a, old: ZERO_SHA },
  ]);
  assert.deepEqual(pushedRefs(Buffer.from('zzzz')), []);
  assert.deepEqual(pushedRefs(Buffer.alloc(0)), []);
});

test('a repository that is not there is a 404, logged as not-found, on github.com and on codeload', async () => {
  const { repos } = repositories();
  const github = await fake({ reposDir: repos, proxyUrl: 'https://127.0.0.1:9' });
  const refs = await send(github.port, 'github.com', '/x/missing/info/refs?service=git-upload-pack');
  const tarball = await send(github.port, 'codeload.github.com', '/x/missing/tar.gz/main');
  await github.close();
  assert.equal(refs.status, 404);
  assert.equal(tarball.status, 404);
  assert.deepEqual(github.entries.map((entry) => [entry.host, entry.status, entry.outcome]), [
    ['github.com', 404, 'not-found'],
    ['codeload.github.com', 404, 'not-found'],
  ]);
});

test('the codeload tarball of a ref unpacks to the commit tree under the directory codeload names, and a HEAD gets its headers', async () => {
  const { repos, commit } = repositories();
  const bare = path.join(repos, 'x/y.git');
  git(bare, 'update-ref', 'refs/heads/feature/x', commit);
  git(bare, 'tag', 'v1.2.0', commit);
  git(bare, 'tag', 'release', commit);
  const github = await fake({ reposDir: repos, proxyUrl: 'https://127.0.0.1:9' });
  // codeload names a tag without its leading v, a branch with its slashes as dashes, and a commit by its full sha.
  const asked = [
    ['main', 'y-main'],
    ['refs/heads/main', 'y-main'],
    ['feature/x', 'y-feature-x'],
    ['v1.2.0', 'y-1.2.0'],
    ['refs/tags/v1.2.0', 'y-1.2.0'],
    ['release', 'y-release'],
    [commit, `y-${commit}`],
    [commit.slice(0, 7), `y-${commit}`],
  ];
  const answers = [];
  for (const [ref] of asked) answers.push(await send(github.port, 'codeload.github.com', `/x/y/tar.gz/${ref}`));
  const unknown = await send(github.port, 'codeload.github.com', '/x/y/tar.gz/no-such-ref');
  const head = await send(github.port, 'codeload.github.com', '/x/y/tar.gz/main', { method: 'HEAD' });
  await github.close();
  assert.equal(head.status, 200, 'pnpm asks with a HEAD before it fetches');
  assert.equal(head.headers['content-type'], 'application/x-gzip');
  assert.equal(head.headers['content-disposition'], 'attachment; filename=y-main.tar.gz');
  assert.equal(head.headers['content-length'], undefined, 'codeload answers a HEAD without a length, as it streams the tarball');
  assert.equal(head.body.length, 0);
  for (const [index, [ref, top]] of asked.entries()) {
    const answer = answers[index];
    assert.equal(answer.status, 200, ref);
    assert.equal(answer.headers['content-type'], 'application/x-gzip', ref);
    assert.equal(answer.headers['content-disposition'], `attachment; filename=${top}.tar.gz`, ref);
    const into = mkdtempSync(path.join(scratch, 'tarball-'));
    writeFileSync(path.join(into, 'y.tar.gz'), answer.body);
    execFileSync('tar', ['-xzf', 'y.tar.gz'], { cwd: into });
    assert.equal(readFileSync(path.join(into, top, 'src/a.txt'), 'utf8'), 'a\n', ref);
    assert.equal(readFileSync(path.join(into, top, 'README.md'), 'utf8'), 'hello\n', ref);
  }
  assert.equal(unknown.status, 404);
  assert.deepEqual(github.entries.map((entry) => entry.outcome), [...asked.map(() => 'served'), 'not-found', 'served']);
});

/**
 * A stand-in package proxy over HTTPS, answering every request with ANSWER
 * and keeping each one it took.
 */
async function standInProxy(answer) {
  const taken = [];
  const server = https.createServer({ cert: tlsFiles.cert, key: tlsFiles.key }, (req, res) => {
    taken.push({ method: req.method, url: req.url, host: req.headers.host, servername: req.socket.servername });
    res.writeHead(answer.status, answer.headers);
    res.end(answer.body);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const close = () => new Promise((resolve) => { server.closeAllConnections(); server.close(() => resolve()); });
  return { url: `https://127.0.0.1:${server.address().port}`, taken, close };
}

test('a release download is forwarded to the package proxy with its path, method and Host unchanged, and its answer passed back', async () => {
  const { repos } = repositories();
  const proxy = await standInProxy({ status: 200, headers: { 'content-type': 'application/octet-stream', 'x-from': 'proxy' }, body: 'the asset' });
  const github = await fake({ reposDir: repos, proxyUrl: proxy.url });
  const download = '/org/tool/releases/download/v1.2.3/tool-linux.tar.gz?x=1';
  const answer = await send(github.port, 'github.com', download);
  const head = await send(github.port, 'github.com', download, { method: 'HEAD' });
  await github.close();
  await proxy.close();
  assert.equal(answer.status, 200);
  assert.equal(answer.body.toString(), 'the asset');
  assert.equal(answer.headers['x-from'], 'proxy');
  assert.equal(head.status, 200);
  assert.deepEqual(proxy.taken, [
    { method: 'GET', url: download, host: 'github.com', servername: 'github.com' },
    { method: 'HEAD', url: download, host: 'github.com', servername: 'github.com' },
  ]);
  assert.deepEqual(github.entries, [
    { service: 'github', host: 'github.com', method: 'GET', path: download, status: 200, outcome: 'forwarded' },
    { service: 'github', host: 'github.com', method: 'HEAD', path: download, status: 200, outcome: 'forwarded' },
  ]);
});

test('a client that closes before the package proxy answers gets nothing, the answer is read to its end, and the fake goes on serving', async () => {
  const { repos } = repositories();
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  let drained;
  const read = new Promise((resolve) => { drained = resolve; });
  const proxy = https.createServer({ cert: tlsFiles.cert, key: tlsFiles.key }, async (req, res) => {
    if (req.url.startsWith('/org/jdk/')) await held;
    res.writeHead(200, { 'content-type': 'application/octet-stream' });
    res.end('x'.repeat(256 * 1024), drained);
  });
  await new Promise((resolve) => proxy.listen(0, '127.0.0.1', resolve));
  // The fake's own server, to see the client's connection close on its side.
  const entries = [];
  const handler = createFakeGitHub({ log: (entry) => entries.push(entry), state: initialState(), proxyCa: tlsFiles.ca, reposDir: repos, proxyUrl: `https://127.0.0.1:${proxy.address().port}` });
  const server = https.createServer({ cert: tlsFiles.cert, key: tlsFiles.key }, handler);
  let closed = 0;
  server.on('secureConnection', (socket) => socket.on('close', () => { closed += 1; }));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const slow = '/org/jdk/releases/download/v17/jdk.tar.gz';
  const gaveUp = new Promise((resolve) => {
    const request = https.request(
      { host: '127.0.0.1', port, path: slow, headers: { host: 'github.com' }, agent: false, ca: tlsFiles.ca, servername: 'github.com' },
      () => resolve('answered'),
    );
    request.on('error', () => resolve('closed'));
    request.end();
    proxy.once('request', () => request.destroy());
  });
  assert.equal(await gaveUp, 'closed');
  await until(() => closed === 1, "the client's connection closed on the fake's side");
  release();
  await read;
  await until(() => entries.length === 1, 'the abandoned line');
  const after = await send(port, 'github.com', '/org/tool/releases/download/v1/tool.tar.gz');
  await new Promise((resolve) => { server.closeAllConnections(); server.close(() => resolve()); });
  await new Promise((resolve) => { proxy.closeAllConnections(); proxy.close(() => resolve()); });
  assert.equal(after.status, 200, 'the fake still serves');
  assert.deepEqual(entries, [
    { service: 'github', host: 'github.com', method: 'GET', path: slow, status: 200, outcome: 'abandoned', reason: 'the client closed before the package proxy answered' },
    { service: 'github', host: 'github.com', method: 'GET', path: '/org/tool/releases/download/v1/tool.tar.gz', status: 200, outcome: 'forwarded' },
  ]);
});

test("a release download of a published release the fake holds is served from its state, the browser_download_url the API gives; a draft's, another release's and a path that does not decode go to the package proxy", async () => {
  const { repos } = repositories();
  const proxy = await standInProxy({ status: 200, headers: { 'content-type': 'application/octet-stream' }, body: 'from the proxy' });
  const github = await fake({ reposDir: repos, proxyUrl: proxy.url });
  const created = await send(github.port, 'api.github.com', '/repos/x/y/releases', { method: 'POST', body: JSON.stringify({ tag_name: 'v1.2.3' }) });
  const uploaded = await send(github.port, 'uploads.github.com', '/repos/x/y/releases/1/assets?name=app.aab', { method: 'POST', body: 'the bytes', headers: { 'content-type': 'application/x-aab' } });
  github.state.releases.push({ id: 2, repository: 'x/y', tag_name: 'draft-1', draft: true, assets: [{ id: 9, name: 'a.bin', data: '' }] });
  github.state.releases.push({ id: 3, repository: 'x/y', tag_name: 'v0', assets: [{ id: 10, name: 'empty' }] }, { id: 4, repository: 'x/y', tag_name: 'bare' });
  const url = JSON.parse(uploaded.body.toString()).browser_download_url;
  assert.equal(created.status, 201);
  assert.equal(url, 'https://github.com/x/y/releases/download/v1.2.3/app.aab');
  const download = await send(github.port, 'github.com', new URL(url).pathname);
  const head = await send(github.port, 'github.com', new URL(url).pathname, { method: 'HEAD' });
  const encoded = await send(github.port, 'github.com', '/x/y/releases/download/v1%2E2%2E3/app%2Eaab');
  const empty = await send(github.port, 'github.com', '/x/y/releases/download/v0/empty');
  const noAsset = await send(github.port, 'github.com', '/x/y/releases/download/v1.2.3/other.bin');
  const noAssets = await send(github.port, 'github.com', '/x/y/releases/download/bare/a.bin');
  const forwarded = [
    '/x/y/releases/download/draft-1/a.bin',
    '/x/y/releases/download/v9/a.bin',
    '/org/tool/releases/download/v1.2.3/app.aab',
    '/x/y/releases/download/v1.2.3',
    '/x/y/releases/download/%E0%A4/app.aab',
  ];
  const proxied = [];
  for (const target of forwarded) proxied.push(await send(github.port, 'github.com', target));
  await github.close();
  await proxy.close();
  assert.deepEqual([download.status, download.headers['content-type'], download.body.toString()], [200, 'application/x-aab', 'the bytes']);
  assert.deepEqual([head.status, head.headers['content-length'], head.body.toString()], [200, '9', '']);
  assert.equal(encoded.body.toString(), 'the bytes', 'escapes in the path decode to the tag and the name');
  assert.deepEqual([empty.status, empty.headers['content-type'], empty.body.length], [200, 'application/octet-stream', 0]);
  assert.equal(noAsset.status, 404, 'a release the state holds has no asset of that name: not asked of the proxy');
  assert.equal(noAssets.status, 404, 'nor any asset');
  for (const answer of proxied) assert.equal(answer.body.toString(), 'from the proxy');
  assert.deepEqual(proxy.taken.map((taken) => taken.url), forwarded);
  const downloads = github.entries.filter((entry) => entry.host === 'github.com');
  assert.deepEqual(downloads.map((entry) => [entry.status, entry.outcome]), [
    [200, 'served'], [200, 'served'], [200, 'served'], [200, 'served'], [404, 'not-found'], [404, 'not-found'],
    ...forwarded.map(() => [200, 'forwarded']),
  ]);
});

test('a release download the package proxy cannot answer is a 502, logged as an error with the reason', async () => {
  const { repos } = repositories();
  const closed = net.createServer();
  await new Promise((resolve) => closed.listen(0, '127.0.0.1', resolve));
  const port = closed.address().port;
  await new Promise((resolve) => closed.close(resolve));
  const github = await fake({ reposDir: repos, proxyUrl: `https://127.0.0.1:${port}` });
  const answer = await send(github.port, 'github.com', '/org/tool/releases/download/v1/a.tgz');
  await github.close();
  assert.equal(answer.status, 502);
  assert.match(answer.body.toString(), /could not reach the package proxy/);
  assert.equal(github.entries[0].outcome, 'error');
  assert.equal(github.entries[0].status, 502);
  assert.match(github.entries[0].reason, /ECONNREFUSED/);
});

test('the API answers the repository, its default branch from HEAD, and its hash algorithm, as actions/checkout asks them', async () => {
  const { repos } = repositories();
  bareRepository(repos, 'x', 'trunk', { branch: 'trunk' });
  const github = await fake({ reposDir: repos, proxyUrl: 'https://127.0.0.1:9' });
  const repository = await send(github.port, 'api.github.com', '/repos/x/y');
  const trunk = await send(github.port, 'api.github.com', '/repos/x/trunk');
  const hash = await send(github.port, 'api.github.com', '/repos/x/y/hash-algorithm');
  const missing = await send(github.port, 'api.github.com', '/repos/x/missing');
  const missingHash = await send(github.port, 'api.github.com', '/repos/x/missing/hash-algorithm');
  await github.close();
  assert.equal(repository.status, 200);
  assert.equal(repository.headers['content-type'], 'application/json; charset=utf-8');
  assert.deepEqual(JSON.parse(repository.body.toString()), { full_name: 'x/y', default_branch: 'main', private: false });
  assert.deepEqual(JSON.parse(trunk.body.toString()), { full_name: 'x/trunk', default_branch: 'trunk', private: false });
  assert.deepEqual(JSON.parse(hash.body.toString()), { hash_algorithm: 'sha1' });
  assert.equal(missing.status, 404);
  assert.deepEqual(JSON.parse(missing.body.toString()), { message: 'Not Found' });
  assert.equal(missingHash.status, 404);
  assert.deepEqual(github.entries.map((entry) => [entry.path, entry.status, entry.outcome]), [
    ['/repos/x/y', 200, 'served'],
    ['/repos/x/trunk', 200, 'served'],
    ['/repos/x/y/hash-algorithm', 200, 'served'],
    ['/repos/x/missing', 404, 'not-found'],
    ['/repos/x/missing/hash-algorithm', 404, 'not-found'],
  ]);
});

test('everything else is a 501, logged as undeclared: other paths and methods on every host, and an unknown host', async () => {
  const { repos } = repositories();
  const github = await fake({ reposDir: repos, proxyUrl: 'https://127.0.0.1:9' });
  const asked = [
    ['GET', 'github.com', '/x/y/issues'],
    ['GET', 'github.com', '/x/y'],
    ['GET', 'github.com', '/.hidden/y/info/refs'],
    ['GET', 'codeload.github.com', '/x/y/zip/main'],
    ['POST', 'codeload.github.com', '/x/y/tar.gz/main'],
    ['GET', 'codeload.github.com', '/x/y/tar.gz/-bad'],
    ['POST', 'api.github.com', '/repos/x/y'],
    ['GET', 'api.github.com', '/repos/x/y/issues'],
    ['POST', 'api.github.com', '/graphql'],
    ['PUT', 'uploads.github.com', '/repos/x/y/releases/1/assets?name=a'],
    ['GET', 'example.com', '/'],
  ];
  const answers = [];
  for (const [method, host, target] of asked) answers.push(await send(github.port, host, target, { method, servername: 'github.com' }));
  await github.close();
  for (const [index, answer] of answers.entries()) {
    assert.equal(answer.status, 501, asked[index].join(' '));
    assert.match(answer.body.toString(), /not declared: /, asked[index].join(' '));
  }
  assert.deepEqual(
    github.entries.map((entry) => [entry.method, entry.host, entry.path, entry.status, entry.outcome]),
    asked.map(([method, host, target]) => [method, host, target, 501, 'undeclared']),
  );
  assert.deepEqual(
    github.entries.filter((entry) => 'detail' in entry).map((entry) => entry.detail),
    ['operation (unnamed): '],
    'only a GraphQL request carries a detail',
  );
});

test('an undeclared GraphQL request is logged with its operation and the start of its query', async () => {
  const { repos } = repositories();
  const github = await fake({ reposDir: repos, proxyUrl: 'https://127.0.0.1:9' });
  const body = JSON.stringify({ query: 'query RepositoryFindRef($owner: String!) { repository(owner: $owner) { id } }', variables: { owner: 'x' } });
  const answer = await send(github.port, 'api.github.com', '/graphql', { method: 'POST', body, headers: { 'content-type': 'application/json' }, servername: 'github.com' });
  await github.close();
  assert.equal(answer.status, 501);
  assert.deepEqual(github.entries.map((entry) => [entry.path, entry.outcome, entry.detail]), [
    ['/graphql', 'undeclared', 'operation RepositoryFindRef: query RepositoryFindRef($owner: String!) { repository(owner: $owner) { id } }'],
  ]);
});

test('a request without a Host header is undeclared, logged with an empty host', async () => {
  const { repos } = repositories();
  const entries = [];
  const handler = createFakeGitHub({ reposDir: repos, proxyUrl: 'https://127.0.0.1:9', log: (entry) => entries.push(entry), state: { pushes: [] } });
  const answer = await new Promise((resolve) => {
    const res = {
      writeHead(status, headers) { this.status = status; this.headers = headers; },
      end(body) { resolve({ status: this.status, body }); },
    };
    handler({ method: 'GET', url: '/x', headers: {} }, res);
  });
  assert.equal(answer.status, 501);
  assert.deepEqual(entries, [{ service: 'github', host: '', method: 'GET', path: '/x', status: 501, outcome: 'undeclared' }]);
});

test('git failing is a 500, logged as an error with the reason, on every route that runs it', async () => {
  const { repos, commit } = repositories();
  const missing = await fake({ reposDir: repos, proxyUrl: 'https://127.0.0.1:9', git: path.join(scratch, 'no-such-git') });
  const spawnFailed = await send(missing.port, 'github.com', '/x/y/info/refs?service=git-upload-pack');
  await missing.close();
  assert.equal(spawnFailed.status, 500);
  assert.match(missing.entries[0].reason, /ENOENT/);

  const backend = await fake({ reposDir: repos, proxyUrl: 'https://127.0.0.1:9', git: failingGit('http-backend') });
  const backendFailed = await send(backend.port, 'github.com', '/x/y/info/refs?service=git-upload-pack');
  await backend.close();
  assert.equal(backendFailed.status, 500);
  assert.match(backend.entries[0].reason, /http-backend broke/);

  const archive = await fake({ reposDir: repos, proxyUrl: 'https://127.0.0.1:9', git: failingGit('archive') });
  const archiveFailed = await send(archive.port, 'codeload.github.com', `/x/y/tar.gz/${commit}`);
  await archive.close();
  assert.equal(archiveFailed.status, 500);
  assert.match(archive.entries[0].reason, /archive broke/);

  // A HEAD builds no archive: pnpm 12 waits on its HEAD for only five to ten
  // seconds, whatever its fetch timeout, then resolves the package through git
  // instead, which fix-tooling-pin refuses; git archive on a loaded machine
  // took longer than that.
  const headOnly = await fake({ reposDir: repos, proxyUrl: 'https://127.0.0.1:9', git: failingGit('archive') });
  const headAnswered = await send(headOnly.port, 'codeload.github.com', `/x/y/tar.gz/${commit}`, { method: 'HEAD' });
  await headOnly.close();
  assert.equal(headAnswered.status, 200);
  assert.equal(headAnswered.headers['content-disposition'], `attachment; filename=y-${commit}.tar.gz`);
  assert.deepEqual(headOnly.entries.map((entry) => [entry.method, entry.status, entry.outcome]), [['HEAD', 200, 'served']]);

  const symbolic = await fake({ reposDir: repos, proxyUrl: 'https://127.0.0.1:9', git: failingGit('symbolic-ref') });
  const symbolicFailed = await send(symbolic.port, 'api.github.com', '/repos/x/y');
  await symbolic.close();
  assert.equal(symbolicFailed.status, 500);
  assert.deepEqual(symbolic.entries.map((entry) => [entry.status, entry.outcome]), [[500, 'error']]);

  const silent = path.join(scratch, 'git-silent');
  writeFileSync(silent, '#!/bin/sh\n[ "$1" = http-backend ] && { cat > /dev/null; printf "no head"; exit 0; }\nexec git "$@"\n');
  chmodSync(silent, 0o755);
  const headless = await fake({ reposDir: repos, proxyUrl: 'https://127.0.0.1:9', git: silent });
  const headlessFailed = await send(headless.port, 'github.com', '/x/y/info/refs?service=git-upload-pack');
  await headless.close();
  assert.equal(headlessFailed.status, 500);
  assert.match(headless.entries[0].reason, /no CGI header/);
});

test('a client that goes away before its request body is read is not answered or logged, on git and on the API', async () => {
  const { repos } = repositories();
  const github = await fake({ reposDir: repos, proxyUrl: 'https://127.0.0.1:9' });
  const tls = await import('node:tls');
  const socket = tls.connect({ port: github.port, host: '127.0.0.1', ca: tlsFiles.ca, servername: 'github.com' });
  await new Promise((resolve) => socket.once('secureConnect', resolve));
  socket.write('POST /x/y/git-upload-pack HTTP/1.1\r\nhost: github.com\r\ncontent-length: 100\r\n\r\nshort');
  const api = tls.connect({ port: github.port, host: '127.0.0.1', ca: tlsFiles.ca, servername: 'api.github.com' });
  await new Promise((resolve) => api.once('secureConnect', resolve));
  api.write('POST /graphql HTTP/1.1\r\nhost: api.github.com\r\ncontent-length: 100\r\n\r\nshort');
  await new Promise((resolve) => setTimeout(resolve, 50));
  socket.destroy();
  api.destroy();
  await new Promise((resolve) => setTimeout(resolve, 50));
  await github.close();
  assert.deepEqual(github.entries, []);
});

/** The flags main needs, with the repositories REPOS and the log LOG. */
function flags(repos, log) {
  return [
    '--repos', repos, '--proxy', 'https://127.0.0.1:9', '--log', log,
    '--cert', path.join(caDir, 'server.pem'), '--key', path.join(caDir, 'server-key.pem'),
  ];
}

test('main refuses an unknown flag, a missing flag, a port that is not one and a proxy that is not a URL, with exit 2', async () => {
  const good = flags(scratch, path.join(scratch, 'unused.jsonl'));
  const cases = [
    [...good, '--fast'],
    [],
    good.filter((word, index, all) => word !== '--repos' && all[index - 1] !== '--repos'),
    [...good, '--port', 'many'],
    [...good, '--port', '70000'],
    good.map((word) => (word === 'https://127.0.0.1:9' ? 'not a url' : word)),
    [...good, 'extra'],
  ];
  for (const argv of cases) {
    const stderr = sink();
    assert.equal(await main(argv, { stderr, stdout: sink() }), 2, argv.join(' '));
    assert.match(stderr.text, /usage: fake-github\.mjs/);
  }
  assert.match(USAGE, /--repos DIR --proxy URL/);
});

test('main exits 1 when the certificate cannot be read, or the port cannot be listened on', async () => {
  const stderr = sink();
  const argv = flags(scratch, path.join(scratch, 'unused.jsonl')).map((word) => (word.endsWith('server.pem') ? path.join(scratch, 'missing.pem') : word));
  assert.equal(await main([...argv, '--port', '0'], { stderr, stdout: sink() }), 1);
  assert.match(stderr.text, /fake-github: .*missing\.pem/);
  const taken = net.createServer();
  await new Promise((resolve) => taken.listen(0, '0.0.0.0', resolve));
  try {
    const busy = sink();
    assert.equal(await main([...flags(scratch, path.join(scratch, 'unused.jsonl')), '--port', String(taken.address().port)], { stderr: busy, stdout: sink() }), 1);
    assert.match(busy.text, new RegExp(`could not listen on port ${taken.address().port}`));
  } finally {
    taken.close();
  }
});

test('main serves until it is stopped, logging to its file, with the state it keeps at /__state', async () => {
  const { repos } = repositories();
  const log = path.join(scratch, 'main.jsonl');
  const stdout = sink();
  let stop;
  const stopped = new Promise((resolve) => { stop = resolve; });
  const done = main([...flags(repos, log), '--port', '0'], { stdout, stderr: sink(), stopped });
  await until(() => stdout.text.startsWith('ready'), 'ready');
  const port = Number(/port=(\d+)/.exec(stdout.text)[1]);
  const state = await send(port, 'github.com', '/__state');
  const repository = await send(port, 'api.github.com', '/repos/x/y');
  stop();
  assert.equal(await done, 0);
  assert.deepEqual(JSON.parse(state.body.toString()), initialState());
  assert.equal(repository.status, 200);
  assert.deepEqual(lines(log).map((entry) => [entry.path, entry.outcome]), [['/__state', 'served'], ['/repos/x/y', 'served']]);
});

test('main starts from the state --seed names, and exits 1 on a seed it cannot read', async () => {
  const { repos } = repositories();
  const seed = path.join(scratch, 'github.json');
  writeFileSync(seed, JSON.stringify({ pulls: [{ repository: 'x/y', number: 3 }] }));
  const stdout = sink();
  let stop;
  const stopped = new Promise((resolve) => { stop = resolve; });
  const done = main([...flags(repos, path.join(scratch, 'seeded.jsonl')), '--seed', seed, '--port', '0'], { stdout, stderr: sink(), stopped });
  await until(() => stdout.text.startsWith('ready'), 'ready');
  const seeded = await send(Number(/port=(\d+)/.exec(stdout.text)[1]), 'github.com', '/__state');
  stop();
  assert.equal(await done, 0);
  assert.deepEqual(JSON.parse(seeded.body.toString()).pulls, [{ repository: 'x/y', number: 3 }]);
  const stderr = sink();
  writeFileSync(seed, 'not json');
  assert.equal(await main([...flags(repos, path.join(scratch, 'seeded.jsonl')), '--seed', seed, '--port', '0'], { stdout: sink(), stderr }), 1);
  assert.match(stderr.text, /fake-github: .*JSON/);
});

test('main writes the seed\'s refs into the repositories before it is ready, and exits 1 naming a seed ref it cannot write', async () => {
  const { repos, commit } = repositories();
  const seed = path.join(scratch, 'refs.json');
  writeFileSync(seed, JSON.stringify({ refs: { 'x/y': { 'tags/v1.2.3': 'HEAD', 'heads/release': commit } }, pulls: [] }));
  const stdout = sink();
  let stop;
  const stopped = new Promise((resolve) => { stop = resolve; });
  const done = main([...flags(repos, path.join(scratch, 'refs.jsonl')), '--seed', seed, '--port', '0'], { stdout, stderr: sink(), stopped });
  await until(() => stdout.text.startsWith('ready'), 'ready');
  const state = await send(Number(/port=(\d+)/.exec(stdout.text)[1]), 'github.com', '/__state?repository=x/y');
  stop();
  assert.equal(await done, 0);
  assert.equal(git(path.join(repos, 'x/y.git'), 'rev-parse', 'refs/tags/v1.2.3'), commit);
  assert.equal(JSON.parse(state.body.toString()).refs['heads/release'], commit);
  assert.equal(JSON.parse(state.body.toString()).refs['tags/v1.2.3'], commit);
  const cases = [
    [{ 'x/none': { 'tags/a': 'HEAD' } }, /x\/none, which is not a repository under/],
    [{ 'not a repository': { 'tags/a': 'HEAD' } }, /not a repository, which is not a repository under/],
    [{ 'x/y': { 'tags/a..b': 'HEAD' } }, /ref tags\/a\.\.b in x\/y is not a ref name/],
    [{ 'x/y': { 'tags/b': 'no-such-commit' } }, /rev-parse no-such-commit in x\/y exited 1/],
  ];
  for (const [refs, message] of cases) {
    writeFileSync(seed, JSON.stringify({ refs }));
    const stderr = sink();
    assert.equal(await main([...flags(repos, path.join(scratch, 'refs.jsonl')), '--seed', seed, '--port', '0'], { stdout: sink(), stderr }), 1);
    assert.match(stderr.text, message);
  }
});

test('main resolves a seeded run\'s head_sha of HEAD or a ref name to that repository\'s commit, and leaves a commit alone', async () => {
  const { repos, commit } = repositories();
  const seed = path.join(scratch, 'runs.json');
  const sha = 'a'.repeat(40);
  const runs = [
    { id: 1, repository: 'x/y', head_sha: 'HEAD' },
    { id: 2, repository: 'x/y', head_sha: sha },
    { id: 3, repository: 'x/y' },
  ];
  writeFileSync(seed, JSON.stringify({ runs }));
  const stdout = sink();
  let stop;
  const stopped = new Promise((resolve) => { stop = resolve; });
  const done = main([...flags(repos, path.join(scratch, 'runs.jsonl')), '--seed', seed, '--port', '0'], { stdout, stderr: sink(), stopped });
  await until(() => stdout.text.startsWith('ready'), 'ready');
  const state = await send(Number(/port=(\d+)/.exec(stdout.text)[1]), 'github.com', '/__state?repository=x/y');
  stop();
  assert.equal(await done, 0);
  assert.deepEqual(JSON.parse(state.body.toString()).runs.map((run) => run.head_sha), [commit, sha, undefined]);
  for (const bad of [{ id: 4, repository: 'x/y', head_sha: 'no-such-ref' }, { id: 5, repository: 'x/none', head_sha: 'HEAD' }, { id: 6, head_sha: 'HEAD' }]) {
    writeFileSync(seed, JSON.stringify({ runs: [bad] }));
    const stderr = sink();
    assert.equal(await main([...flags(repos, path.join(scratch, 'runs.jsonl')), '--seed', seed, '--port', '0'], { stdout: sink(), stderr }), 1);
    assert.match(stderr.text, new RegExp(`run ${bad.id} has head_sha ${bad.head_sha}, which does not resolve in`));
  }
});

/** The refs git ls-remote sees in x/y on the fake at PORT, as `{ ref: sha }`. */
async function lsRemote(port, dir) {
  const { stdout } = await client(port, dir, 'ls-remote', `https://github.com:${port}/x/y`);
  return Object.fromEntries(stdout.trim().split('\n').map((line) => line.split('\t').reverse()));
}

test('refs live in the bare repository: an API-made ref is cloned, a pushed tag cannot be reserved, a release makes its tag', async () => {
  const { repos, commit } = repositories();
  const github = await fake({ reposDir: repos, proxyUrl: 'https://127.0.0.1:9' });
  const into = mkdtempSync(path.join(scratch, 'refs-'));
  const api = (method, target, body) => send(github.port, 'api.github.com', target, { method, body: body && JSON.stringify(body) });
  assert.equal((await api('POST', '/repos/x/y/git/refs', { ref: 'refs/tags/v1', sha: commit })).status, 201);
  assert.equal((await lsRemote(github.port, into))['refs/tags/v1'], commit, 'an API-made ref is visible to git');
  git(path.join(repos, 'x/y.git'), 'tag', 'pushed', commit);
  const taken = await api('POST', '/repos/x/y/git/refs', { ref: 'refs/tags/pushed', sha: commit });
  assert.equal(taken.status, 422, 'a tag already in the repository cannot be reserved');
  assert.equal((await api('POST', '/repos/x/y/git/refs', { ref: 'refs/tags/v2', sha: 'f'.repeat(40) })).status, 422, 'an object the repository lacks');
  assert.equal(JSON.parse((await api('GET', '/repos/x/y/git/ref/tags/pushed')).body.toString()).object.sha, commit);
  assert.equal((await api('POST', '/repos/x/y/releases', { tag_name: 'v3', name: 'Three' })).status, 201);
  assert.equal((await api('POST', '/repos/x/y/releases', { tag_name: 'v4', target_commitish: 'main' })).status, 201);
  assert.equal((await api('POST', '/repos/x/y/releases', { tag_name: 'pushed' })).status, 201, 'a release on a tag that exists');
  assert.equal((await api('POST', '/repos/x/y/releases', { tag_name: 'v5', target_commitish: 'no-such-branch' })).status, 422);
  assert.equal((await api('POST', '/repos/x/y/releases', { tag_name: 'bad..tag' })).status, 422);
  const remote = await lsRemote(github.port, into);
  assert.equal(remote['refs/tags/v3'], commit, 'creating a release makes its tag');
  assert.equal(remote['refs/tags/v4'], commit);
  assert.equal(remote['refs/tags/v5'], undefined);
  assert.equal((await api('DELETE', '/repos/x/y/git/refs/tags/v1')).status, 204);
  assert.equal((await lsRemote(github.port, into))['refs/tags/v1'], undefined, 'a deleted ref is gone from git');
  assert.equal((await api('DELETE', '/repos/x/y/git/refs/tags/v1')).status, 422);
  await github.close();
});

test('GET /__state?repository= serves that repository flat, its refs from git; a repository not there or not a name is a 404', async () => {
  const { repos, commit } = repositories();
  const github = await fake({ reposDir: repos, proxyUrl: 'https://127.0.0.1:9' });
  const api = (method, target, body, host = 'api.github.com') => send(github.port, host, target, { method, body });
  await api('POST', '/repos/x/y/releases', JSON.stringify({ tag_name: 'v1.2.3', name: 'One', prerelease: true }));
  await send(github.port, 'uploads.github.com', '/repos/x/y/releases/1/assets?name=app.aab', { method: 'POST', body: 'bytes', headers: { 'content-type': 'application/octet-stream' } });
  github.state.pushes.push({ repository: 'x/y', ref: 'refs/heads/gh-pages', sha: commit }, { repository: 'x/other', ref: 'refs/heads/main', sha: commit });
  github.state.runs.push({ id: 1, repository: 'x/y', workflow: 'ci.yml', head_sha: commit, status: 'completed' });
  const view = await send(github.port, 'github.com', '/__state?repository=x/y');
  const missing = await send(github.port, 'github.com', '/__state?repository=x/missing');
  const traversal = await send(github.port, 'github.com', '/__state?repository=../x');
  const bare = await send(github.port, 'github.com', '/__state?repository=x');
  await github.close();
  assert.equal(view.status, 200);
  assert.deepEqual(JSON.parse(view.body.toString()), {
    refs: { 'heads/main': commit, 'tags/v1.2.3': commit },
    releases: [{ tag: 'v1.2.3', name: 'One', draft: false, prerelease: true, assets: ['app.aab'] }],
    pushes: [{ ref: 'refs/heads/gh-pages', sha: commit }],
    dispatches: [],
    runs: [{ id: 1, workflow: 'ci.yml', head_sha: commit, status: 'completed' }],
    pulls: [],
    sarifs: [],
    databases: [],
  });
  for (const answer of [missing, traversal, bare]) assert.equal(answer.status, 404);
});

test('owner and repository names are case-insensitive on every host: git, codeload, release downloads and /__state reach the repository, which keeps its canonical name; a draft\'s untagged download is a 404', async () => {
  const { repos } = repositories();
  const commit = bareRepository(repos, 'Blink', 'Mobile-App');
  const proxy = await standInProxy({ status: 200, headers: {}, body: 'from the proxy' });
  const github = await fake({ reposDir: repos, proxyUrl: proxy.url });
  const into = mkdtempSync(path.join(scratch, 'case-'));
  await client(github.port, into, 'clone', '-q', `https://github.com:${github.port}/blink/mobile-app.git`, 'clone');
  const work = path.join(into, 'clone');
  git(work, 'commit', '-q', '--allow-empty', '-m', 'second');
  await client(github.port, work, 'push', '-q', 'origin', 'HEAD:refs/heads/feature');
  const tarball = await send(github.port, 'codeload.github.com', '/BLINK/MOBILE-APP/tar.gz/main');
  const created = await send(github.port, 'api.github.com', '/repos/blink/mobile-app/releases', { method: 'POST', body: JSON.stringify({ tag_name: 'v1' }) });
  const id = JSON.parse(created.body.toString()).id;
  await send(github.port, 'uploads.github.com', `/repos/BLINK/Mobile-app/releases/${id}/assets?name=a.txt`, { method: 'POST', body: 'bytes', headers: { 'content-type': 'text/plain' } });
  github.state.releases.push({ id: 9, repository: 'Blink/Mobile-App', tag_name: 'v2', draft: true, assets: [{ id: 90, name: 'b.txt', data: '' }] });
  const download = await send(github.port, 'github.com', '/blink/MOBILE-APP/releases/download/v1/a.txt');
  const draft = await send(github.port, 'github.com', `/blink/mobile-app/releases/download/${untaggedName({ repository: 'Blink/Mobile-App', id: 9 })}/b.txt`);
  const view = await send(github.port, 'github.com', '/__state?repository=blink/MOBILE-APP');
  await github.close();
  await proxy.close();
  assert.equal(git(path.join(repos, 'Blink/Mobile-App.git'), 'rev-parse', 'refs/heads/feature'), git(work, 'rev-parse', 'HEAD'), 'the push landed in the repository on disk');
  assert.equal(git(work, 'rev-parse', 'HEAD~1'), commit);
  assert.deepEqual(github.state.pushes.map((push) => push.repository), ['Blink/Mobile-App'], 'recorded by its canonical name');
  assert.deepEqual([tarball.status, tarball.headers['content-disposition']], [200, 'attachment; filename=Mobile-App-main.tar.gz'], 'codeload names the directory as the repository was created');
  assert.deepEqual([download.status, download.body.toString()], [200, 'bytes']);
  assert.deepEqual([draft.status, draft.body.toString()], [404, 'Not Found'], "a draft's untagged download is not served, nor forwarded");
  assert.deepEqual(proxy.taken, []);
  const flat = JSON.parse(view.body.toString());
  assert.deepEqual([flat.releases.map((release) => release.tag), flat.pushes.map((push) => push.ref), flat.refs['tags/v1']], [['v1', 'v2'], ['refs/heads/feature'], commit]);
});

test("main writes a seed's refs and resolves its runs by a repository named in any case, and keys them by the canonical name", async () => {
  const { repos } = repositories();
  const commit = bareRepository(repos, 'Blink', 'Mobile-App');
  const seed = path.join(scratch, 'case-seed.json');
  writeFileSync(seed, JSON.stringify({ refs: { 'blink/mobile-app': { 'tags/s1': 'HEAD' } }, runs: [{ id: 1, repository: 'BLINK/mobile-app', workflow: 'ci.yml', head_sha: 'HEAD', status: 'completed' }] }));
  const stdout = sink();
  let stop;
  const stopped = new Promise((resolve) => { stop = resolve; });
  const done = main([...flags(repos, path.join(scratch, 'case-seed.jsonl')), '--seed', seed, '--port', '0'], { stdout, stderr: sink(), stopped });
  await until(() => stdout.text.startsWith('ready'), 'ready');
  const state = await send(Number(/port=(\d+)/.exec(stdout.text)[1]), 'github.com', '/__state?repository=Blink/Mobile-App');
  stop();
  assert.equal(await done, 0);
  const flat = JSON.parse(state.body.toString());
  assert.deepEqual([flat.refs['tags/s1'], flat.runs.map((run) => run.head_sha)], [commit, [commit]]);
});

test('a path that tries to climb out of the repositories is undeclared, plain or percent-encoded', async () => {
  const { repos } = repositories();
  const github = await fake({ reposDir: repos, proxyUrl: 'https://127.0.0.1:9' });
  const asked = [
    ['github.com', '/../x/y/info/refs'],
    ['github.com', '/x/../info/refs'],
    ['github.com', '/x/%2e%2e/info/refs'],
    ['github.com', '/%2e%2e/y/git-upload-pack'],
    ['codeload.github.com', '/x/../tar.gz/main'],
    ['codeload.github.com', '/%2e%2e/y/tar.gz/main'],
    ['api.github.com', '/repos/../y'],
    ['api.github.com', '/repos/x/%2e%2e/git/ref/tags/v1'],
    ['github.com', '//etc/passwd/info/refs'],
    ['github.com', '/x/y/../../../../etc/info/refs'],
    ['github.com', '/x/%2E%2E%2F%2E%2E/info/refs'],
    ['github.com', '/%2Fetc/y/info/refs'],
    ['codeload.github.com', '//etc/y/tar.gz/main'],
    ['api.github.com', '/repos//etc/y'],
    ['api.github.com', '/repos/x/..%2F..%2Fother/git/refs'],
    ['uploads.github.com', '/repos/../y/releases/1/assets?name=a'],
  ];
  const answers = [];
  for (const [host, target] of asked) answers.push(await send(github.port, host, target, { method: host === 'uploads.github.com' ? 'POST' : 'GET' }));
  const pushes = [];
  for (const target of ['/../x/y/git-receive-pack', '/x/%2e%2e/git-receive-pack', '//tmp/y/git-receive-pack']) {
    pushes.push(await send(github.port, 'github.com', target, { method: 'POST', headers: { 'content-type': 'application/x-git-receive-pack-request' }, body: '0000' }));
  }
  // A ref that climbs is a ref name git does not hold, never a path: a 404.
  const climbingRef = await send(github.port, 'codeload.github.com', '/x/y/tar.gz/main/../../../../etc');
  await github.close();
  for (const [index, answer] of answers.entries()) assert.equal(answer.status, 501, asked[index].join(''));
  for (const answer of pushes) assert.equal(answer.status, 501, 'a push that climbs is undeclared');
  assert.equal(climbingRef.status, 404);
  assert.deepEqual(github.state.pushes, []);
});

test("a GraphQL request's owner or name that climbs, or is absolute, names no repository: nothing outside the repositories is read", async () => {
  const { repos } = repositories();
  // A repository beside the repositories directory, which a climbing name would reach.
  const outside = `outside-${made}`;
  bareRepository(scratch, outside, 'o');
  const github = await fake({ reposDir: repos, proxyUrl: 'https://127.0.0.1:9' });
  const graphql = async (operationName, variables) => JSON.parse((await send(github.port, 'api.github.com', '/graphql', { method: 'POST', body: JSON.stringify({ operationName, variables }) })).body.toString());
  const asked = [
    { owner: '..', repo: `${outside}/o` },
    { owner: `../${outside}`, repo: 'o' },
    { owner: '%2e%2e', repo: `${outside}/o` },
    { owner: path.join(scratch, outside), repo: 'o' },
    { owner: 'x', repo: `../../${outside}/o` },
  ];
  const histories = [];
  const lookups = [];
  for (const variables of asked) {
    histories.push(await graphql('pullRequestsSince', { ...variables, targetBranch: 'main', num: 10 }));
    lookups.push(await graphql('RepositoryReleaseByTag', { owner: variables.owner, name: variables.repo, tagName: 'v1' }));
  }
  const inside = await graphql('pullRequestsSince', { owner: 'x', repo: 'y', targetBranch: 'main', num: 10 });
  await github.close();
  for (const [index, answer] of histories.entries()) assert.deepEqual(answer, { data: { repository: null } }, JSON.stringify(asked[index]));
  for (const answer of lookups) assert.equal(answer.errors[0].type, 'NOT_FOUND');
  assert.equal(inside.data.repository.ref.target.history.nodes.length, 1, 'a whole name still reads its repository');
});

test('a release download with a dot segment, plain, encoded or behind a backslash, is undeclared and never reaches the package proxy', async () => {
  const { repos } = repositories();
  const proxy = await standInProxy({ status: 200, headers: {}, body: 'should not be fetched' });
  const github = await fake({ reposDir: repos, proxyUrl: proxy.url });
  const climbing = [
    '/org/tool/releases/download/../../../evil/x',
    '/org/tool/releases/download/%2e%2e/%2E%2E/.%2e/evil/x',
    '/org/tool/releases/download/v1/./a.tgz',
    '/org/tool/releases/download/v1\\..\\..\\..\\evil',
  ];
  const answers = [];
  for (const target of climbing) answers.push(await send(github.port, 'github.com', target));
  await github.close();
  await proxy.close();
  for (const [index, answer] of answers.entries()) assert.equal(answer.status, 501, climbing[index]);
  assert.deepEqual(proxy.taken, []);
});

test('hasDotSegment finds a dot segment, plain or encoded, between slashes or backslashes, and nothing else', () => {
  for (const pathname of ['/a/../b', '/a/./b', '/a/..', '/%2e%2E/b', '/a/.%2e', '/a\\..\\b', '..']) assert.equal(hasDotSegment(pathname), true, pathname);
  for (const pathname of ['/a/b', '/a/..b', '/a/b..', '/a/...', '/a%2e%2e/b', '/a/..%5cb', '/v1.2.3/x']) assert.equal(hasDotSegment(pathname), false, pathname);
});

test('run as a program, it says ready, answers, and exits 0 on SIGTERM', async () => {
  const { repos } = repositories();
  const log = path.join(scratch, 'program.jsonl');
  const child = spawn(process.execPath, [SCRIPT, ...flags(repos, log), '--port', '0'], { stdio: ['ignore', 'pipe', 'inherit'] });
  let out = '';
  child.stdout.on('data', (chunk) => { out += chunk; });
  const exited = new Promise((resolve) => child.on('exit', (code) => resolve(code)));
  await until(() => out.startsWith('ready'), 'the program to say ready');
  const answer = await send(Number(/port=(\d+)/.exec(out)[1]), 'uploads.github.com', '/x');
  child.kill('SIGTERM');
  assert.equal(await exited, 0);
  assert.equal(answer.status, 501);
  assert.equal(lines(log)[0].outcome, 'undeclared');
});

test('a push needs credentials: without them info/refs and git-receive-pack are a 401 Basic challenge, the first logged as challenged and the second as denied, and nothing lands; a clone needs none', async () => {
  const { repos, commit } = repositories();
  const github = await fake({ reposDir: repos, proxyUrl: 'https://127.0.0.1:9' });
  const into = mkdtempSync(path.join(scratch, 'anonymous-'));
  const url = `https://github.com:${github.port}/x/y`;
  await anonymousClient(github.port, into, 'clone', '-q', url, 'work');
  const work = path.join(into, 'work');
  git(work, 'commit', '-q', '--allow-empty', '-m', 'anonymous');
  await assert.rejects(anonymousClient(github.port, work, 'push', '-q', 'origin', 'HEAD:refs/heads/main'), /could not read Username|Authentication failed|401/);
  const basicWithoutPassword = { authorization: `Basic ${Buffer.from('x-access-token:').toString('base64')}` };
  const receivePack = await send(github.port, 'github.com', '/x/y.git/git-receive-pack', {
    method: 'POST',
    headers: { 'content-type': 'application/x-git-receive-pack-request', ...basicWithoutPassword },
    body: '0000',
  });
  const advertisement = await send(github.port, 'github.com', '/x/y/info/refs?service=git-receive-pack', { headers: { authorization: '' } });
  await github.close();
  for (const answer of [receivePack, advertisement]) {
    assert.equal(answer.status, 401);
    assert.equal(answer.headers['www-authenticate'], 'Basic realm="GitHub"');
  }
  assert.equal(git(path.join(repos, 'x/y.git'), 'rev-parse', 'main'), commit, 'nothing landed');
  assert.deepEqual(github.state.pushes, []);
  // The advertisement's 401 is the challenge git answers when it has credentials: challenged, not denied.
  const refused = (outcome) => github.entries.filter((entry) => entry.outcome === outcome).map((entry) => `${entry.method} ${entry.path} ${entry.status}`);
  assert.ok(refused('challenged').includes('GET /x/y/info/refs?service=git-receive-pack 401'), JSON.stringify(github.entries));
  assert.deepEqual(refused('denied'), ['POST /x/y.git/git-receive-pack 401'], 'only the receive-pack itself is denied');
  assert.ok(github.entries.some((entry) => entry.path.startsWith('/x/y/info/refs?service=git-upload-pack') && entry.status === 200), 'the clone was served');
});

test('git with credentials in the URL is challenged on its anonymous first request, then pushes with them: the push lands and nothing is denied', async () => {
  const { repos } = repositories();
  const github = await fake({ reposDir: repos, proxyUrl: 'https://127.0.0.1:9' });
  const into = mkdtempSync(path.join(scratch, 'challenged-'));
  await anonymousClient(github.port, into, 'clone', '-q', `https://github.com:${github.port}/x/y`, 'work');
  const work = path.join(into, 'work');
  git(work, 'commit', '-q', '--allow-empty', '-m', 'challenged');
  const pushed = git(work, 'rev-parse', 'HEAD');
  await anonymousClient(github.port, work, 'push', '-q', `https://x-access-token:integration-fake-token@github.com:${github.port}/x/y`, 'HEAD:refs/heads/main');
  await github.close();
  assert.equal(git(path.join(repos, 'x/y.git'), 'rev-parse', 'main'), pushed, 'the push landed');
  assert.deepEqual(github.state.pushes, [{ repository: 'x/y', ref: 'refs/heads/main', sha: pushed }]);
  const advertisements = github.entries.filter((entry) => entry.path === '/x/y/info/refs?service=git-receive-pack').map((entry) => [entry.status, entry.outcome]);
  assert.deepEqual(advertisements, [[401, 'challenged'], [200, 'served']], 'challenged first, then answered with the credentials');
  assert.deepEqual(github.entries.filter((entry) => entry.outcome === 'denied'), []);
});

test('git refuses a push that deletes the default branch', async () => {
  const { repos, commit } = repositories();
  const github = await fake({ reposDir: repos, proxyUrl: 'https://127.0.0.1:9' });
  const into = mkdtempSync(path.join(scratch, 'delete-main-'));
  await client(github.port, into, 'clone', '-q', `https://github.com:${github.port}/x/y`, 'work');
  await assert.rejects(client(github.port, path.join(into, 'work'), 'push', 'origin', ':refs/heads/main'), /deletion of the current branch prohibited/);
  await github.close();
  assert.equal(git(path.join(repos, 'x/y.git'), 'rev-parse', 'main'), commit);
  assert.deepEqual(github.state.pushes, []);
});

test("a GraphQL request's owner or name that is not a string names no repository", async () => {
  const { repos } = repositories();
  const github = await fake({ reposDir: repos, proxyUrl: 'https://127.0.0.1:9' });
  const answers = [];
  for (const variables of [{ owner: ['x'], repo: 'y' }, { owner: 'x', repo: ['y'] }, { owner: 1, repo: 'y' }]) {
    const answer = await send(github.port, 'api.github.com', '/graphql', { method: 'POST', body: JSON.stringify({ operationName: 'pullRequestsSince', variables: { ...variables, targetBranch: 'main' } }) });
    answers.push([answer.status, JSON.parse(answer.body.toString())]);
  }
  await github.close();
  for (const answer of answers) assert.deepEqual(answer, [200, { data: { repository: null } }]);
});

test('a log that cannot be written ends the connection and never takes the server down: after the answer, on a 501, and on a 500', async () => {
  const { repos } = repositories();
  const failing = { log: () => { throw new Error('the log is full'); } };
  const github = await fake({ reposDir: repos, proxyUrl: 'https://127.0.0.1:9', ...failing });
  const answered = await send(github.port, 'api.github.com', '/repos/x/missing');
  const undeclared = await send(github.port, 'api.github.com', '/nothing-here');
  await github.close();
  const broken = await fake({ reposDir: repos, proxyUrl: 'https://127.0.0.1:9', git: failingGit('symbolic-ref'), ...failing });
  const failed = await send(broken.port, 'api.github.com', '/repos/x/y');
  const after = await send(broken.port, 'github.com', '/__state');
  await broken.close();
  // Each answer was written before its log line failed, so it arrives or the
  // connection ends under it; either way the process lives on to answer the next.
  for (const [answer, status] of [[answered, 404], [undeclared, 501], [failed, 500], [after, 200]]) {
    assert.ok(answer.status === status || answer.error, `${status}: ${JSON.stringify(answer.status ?? answer.error.code)}`);
  }
});

test('actContainerName gives the names act 0.2.99 gave the job containers of a real run', () => {
  assert.equal(actContainerName('caller/Checks/Secrets'), 'act-caller-Checks-Secrets-c84d161ec8c193f0ffefeb463ba61ec70f2ca39f559908d033becba073194cf0');
  assert.equal(
    actContainerName('Release iOS/Publish store/Store'),
    'act-Release-iOS-Publish-store-Store-478a419cbcc038c4e7816b5c894e55199bfe97cb748e86b5a502cd191f6f9889',
  );
  assert.equal(actContainerName('x'.repeat(80)).length, 63 + 1 + 64, 'a long name is cut to 63 characters before its hash');
});

test('jobOf names the job whose container sent the request, from the last line for its address, and judges every other source', async () => {
  const code = actContainerName('caller/Checks/Code');
  let text = `10.0.0.5 ${actContainerName('caller/Checks/Docs')}\n10.0.0.5 ${code}\n10.0.0.6 act-stranger-0000\n10.0.0.7 integration-run-act\n10.0.0.8 ${code}\n10.0.0.8 -\n`;
  const slept = [];
  const judge = jobOf({
    jobs: { 'caller/Checks/Code        ': { contents: 'write', workflows: 'write' }, 'caller/Checks/Docs': {} },
    read: () => text,
    wait: 3,
    poll: 1,
    sleep: async (ms) => slept.push(ms),
  });
  const from = (remoteAddress) => judge({ socket: { remoteAddress } });
  assert.deepEqual(await from('::ffff:10.0.0.5'), { who: 'caller/Checks/Code', permissions: { contents: 'write' } }, 'the padding and workflows left out');
  assert.deepEqual(await from('10.0.0.6'), { who: 'the act container act-stranger-0000, of no job the permissions name', permissions: {} });
  assert.deepEqual(await from('10.0.0.7'), { who: 'unattributed', permissions: null });
  assert.deepEqual(await from('127.0.0.1'), { who: 'unattributed', permissions: null });
  assert.deepEqual(await from('::1'), { who: 'unattributed', permissions: null });
  assert.deepEqual(slept, []);
  assert.deepEqual(await from('10.0.0.8'), { who: 'an address no container was recorded at (10.0.0.8)', permissions: {} }, 'a container that left');
  assert.deepEqual(slept, [1, 1, 1], 'looked for again until the wait ran out');
  assert.deepEqual(await judge({}), { who: 'an address no container was recorded at (none)', permissions: {} });
  // Recorded while it waits: found.
  const late = jobOf({ jobs: { 'caller/Checks/Code': { contents: 'read' } }, read: () => text, wait: 5, poll: 1, sleep: async () => { text += `10.0.0.9 ${code}\n`; } });
  assert.deepEqual(await late({ socket: { remoteAddress: '10.0.0.9' } }), { who: 'caller/Checks/Code', permissions: { contents: 'read' } });
  // A file not written yet records nothing; the real sleep is used without one.
  const unwritten = jobOf({ jobs: { a: null }, addresses: path.join(scratch, 'not-written'), wait: 1, poll: 1 });
  assert.equal((await unwritten({ socket: { remoteAddress: '10.0.0.5' } })).who, 'an address no container was recorded at (10.0.0.5)');
});

test('movedOn looks again whether a refused write is another job\'s, only for a GITHUB_TOKEN that is judged', async () => {
  const grants = [];
  const slept = [];
  const authority = (jobOf, settle = 3) => createAuthority({ jobOf, settle, poll: 1, sleep: async (ms) => slept.push(ms) });
  const req = { headers: { authorization: TOKEN } };
  const judged = authority(async () => ({ who: grants.shift() ?? 'Prepare' }));
  assert.equal(await judged.movedOn(req, 'Prepare'), false, 'the same job until the time ran out');
  assert.deepEqual(slept, [1, 1, 1]);
  grants.push('Prepare', 'Release');
  assert.equal(await judged.movedOn(req, 'Prepare'), true);
  assert.equal(slept.length, 5, 'no look after the answer');
  assert.equal(await judged.movedOn({ headers: { authorization: 'token other' } }, 'Prepare'), false);
  assert.equal(await authority(undefined).movedOn(req, 'Prepare'), false);
  assert.equal(slept.length, 5, 'neither of those waits');
  // The real sleep, without one of its own.
  assert.equal(await createAuthority({ jobOf: async () => ({ who: 'Release' }), settle: 1, poll: 1 }).movedOn(req, 'Prepare'), true);
});

// Docker lent the address of the job that ended to the next one, and run.sh had
// not recorded it yet: the first look names the job that ended.
test('a write first judged as the job that had its address before is served as its own job\'s, through the API and as a push', async () => {
  const { repos } = repositories();
  let looks = 0;
  const jobOf = async () => (looks++ === 0 ? { who: 'Prepare', permissions: { contents: 'read' } } : { who: 'Release', permissions: { contents: 'write' } });
  const github = await fake({ reposDir: repos, proxyUrl: 'https://127.0.0.1:9', authority: createAuthority({ jobOf, settle: 5, poll: 1 }) });
  const into = mkdtempSync(path.join(scratch, 'moved-on-'));
  await client(github.port, into, 'clone', '-q', `https://github.com:${github.port}/x/y`, 'work');
  const work = path.join(into, 'work');
  git(work, 'commit', '-q', '--allow-empty', '-m', 'plain');
  await client(github.port, work, 'push', '-q', 'origin', 'HEAD:refs/heads/main');
  assert.equal(git(path.join(repos, 'x/y.git'), 'rev-parse', 'main'), git(work, 'rev-parse', 'HEAD'));
  looks = 0;
  const created = await send(github.port, 'api.github.com', '/repos/x/y/git/refs', { method: 'POST', body: JSON.stringify({ ref: 'refs/tags/moved', sha: git(work, 'rev-parse', 'HEAD') }) });
  assert.equal(created.status, 201);
  assert.deepEqual(github.entries.filter((entry) => entry.outcome === 'forbidden'), []);
  assert.equal(github.entries.at(-1).job, 'Release');
  await github.close();
});

test('a push by a token without contents: write is GitHub 403, forbidden; a change under .github/workflows/ without workflows: write is refused and put back', async () => {
  const { repos, commit } = repositories();
  let grant = { who: 'caller/Release', permissions: { contents: 'read' } };
  const github = await fake({ reposDir: repos, proxyUrl: 'https://127.0.0.1:9', authority: createAuthority({ jobOf: async () => grant }) });
  const into = mkdtempSync(path.join(scratch, 'push-forbidden-'));
  const url = `https://github.com:${github.port}/x/y`;
  await client(github.port, into, 'clone', '-q', url, 'work');
  const work = path.join(into, 'work');
  git(work, 'commit', '-q', '--allow-empty', '-m', 'plain');
  await assert.rejects(client(github.port, work, 'push', '-q', 'origin', 'HEAD:refs/heads/main'), /403/);
  assert.equal(git(path.join(repos, 'x/y.git'), 'rev-parse', 'main'), commit, 'nothing moved');
  assert.deepEqual(github.entries.filter((entry) => entry.outcome === 'forbidden').map((entry) => [entry.status, entry.job, entry.detail]), [
    [403, 'caller/Release', 'caller/Release has no contents: write'],
  ]);
  grant = { who: 'caller/Release', permissions: { contents: 'write' } };
  await client(github.port, work, 'push', '-q', 'origin', 'HEAD:refs/heads/main');
  const served = github.entries.filter((entry) => entry.outcome === 'served' && entry.method === 'POST');
  const byService = (service) => served.filter((entry) => entry.path.endsWith(`/${service}`)).map((entry) => entry.job);
  assert.deepEqual(byService('git-receive-pack'), ['caller/Release'], 'a served push names the job it was judged as');
  assert.ok(byService('git-upload-pack').length > 0 && byService('git-upload-pack').every((job) => job === undefined), 'a fetch is judged as none');
  const plain = git(work, 'rev-parse', 'HEAD');
  mkdirSync(path.join(work, '.github/workflows'), { recursive: true });
  writeFileSync(path.join(work, '.github/workflows/ci.yml'), 'on: push\n');
  git(work, 'add', '.github');
  git(work, 'commit', '-q', '-m', 'a workflow');
  await assert.rejects(client(github.port, work, 'push', '-q', 'origin', 'HEAD:refs/heads/main', 'HEAD:refs/heads/topic'), /403/);
  assert.equal(git(path.join(repos, 'x/y.git'), 'rev-parse', 'main'), plain, 'main put back');
  assert.throws(() => git(path.join(repos, 'x/y.git'), 'rev-parse', '--verify', '-q', 'refs/heads/topic'), 'the new branch removed');
  assert.match(github.entries.at(-1).detail, /refusing to allow a GitHub App to create or update workflow `\.github\/workflows\/ci\.yml` without `workflows` permission/);
  assert.equal(github.entries.at(-1).outcome, 'forbidden');
  // A new branch at a commit another ref holds brings no change; a deletion none either.
  await client(github.port, work, 'push', '-q', 'origin', `${plain}:refs/heads/plain`);
  await client(github.port, work, 'push', '-q', 'origin', ':refs/heads/plain');
  // The App's token with workflows: write may.
  grant = { who: 'the App installation token', permissions: null };
  await client(github.port, work, 'push', '-q', 'origin', 'HEAD:refs/heads/main');
  await github.close();
  assert.equal(git(path.join(repos, 'x/y.git'), 'rev-parse', 'main'), git(work, 'rev-parse', 'HEAD'));
  assert.deepEqual(github.state.pushes.map((push) => push.ref), ['refs/heads/main', 'refs/heads/plain', 'refs/heads/plain', 'refs/heads/main']);
});

test("a push is held to the workflows rule against the default branch's tip as it was before the push: a new tag at an older commit, two new refs at once, a removal, an orphan branch, a repository whose default branch has no commit", async () => {
  const { repos } = repositories();
  const bare = path.join(repos, 'x/y.git');
  const github = await fake({ reposDir: repos, proxyUrl: 'https://127.0.0.1:9', authority: createAuthority({ jobOf: async () => ({ who: 'caller/Release', permissions: { contents: 'write' } }) }) });
  const into = mkdtempSync(path.join(scratch, 'push-workflows-'));
  await client(github.port, into, 'clone', '-q', `https://github.com:${github.port}/x/y`, 'work');
  const work = path.join(into, 'work');
  const refused = async (args, what) => {
    await assert.rejects(client(github.port, work, 'push', '-q', 'origin', ...args), /403/, what);
    assert.equal(github.entries.at(-1).outcome, 'forbidden', what);
    assert.match(github.entries.at(-1).detail, /^caller\/Release: refusing to allow a GitHub App to create or update workflow `\.github\/workflows\/ci\.yml`/, what);
  };
  const exists = (ref) => {
    try {
      git(bare, 'rev-parse', '--verify', '-q', ref);
      return true;
    } catch {
      return false;
    }
  };
  // The workflow reaches main through a token that may (the setup cell's, not judged), then main changes it.
  mkdirSync(path.join(work, '.github/workflows'), { recursive: true });
  writeFileSync(path.join(work, '.github/workflows/ci.yml'), 'on: push\n');
  git(work, 'add', '.github');
  git(work, 'commit', '-q', '-m', 'a workflow');
  const older = git(work, 'rev-parse', 'HEAD');
  git(work, 'push', '-q', bare, 'HEAD:refs/heads/main');
  writeFileSync(path.join(work, '.github/workflows/ci.yml'), 'on: pull_request\n');
  git(work, 'commit', '-q', '-am', 'the workflow changed');
  git(work, 'push', '-q', bare, 'HEAD:refs/heads/main');
  await refused([`${older}:refs/tags/v1-build.3`], 'a new tag at an older commit than the tip');
  assert.equal(exists('refs/tags/v1-build.3'), false, 'put back');
  await client(github.port, work, 'push', '-q', 'origin', 'HEAD:refs/tags/v1-build.4');
  assert.equal(exists('refs/tags/v1-build.4'), true, 'a new tag at the tip is not refused');
  writeFileSync(path.join(work, '.github/workflows/ci.yml'), 'on: workflow_dispatch\n');
  git(work, 'commit', '-q', '-am', 'a second change');
  await refused(['HEAD:refs/heads/x', 'HEAD:refs/tags/v1'], 'two new refs at once');
  assert.deepEqual([exists('refs/heads/x'), exists('refs/tags/v1')], [false, false], 'both put back');
  // A removal is a workflow change too: of the default branch moved past it, and of a new branch whose commits bring it.
  const tipBefore = git(bare, 'rev-parse', 'main');
  git(work, 'rm', '-q', '.github/workflows/ci.yml');
  git(work, 'commit', '-q', '-m', 'the workflow removed');
  await refused(['HEAD:refs/heads/main'], 'the default branch moved to a commit that removes a workflow');
  assert.equal(git(bare, 'rev-parse', 'main'), tipBefore, 'main put back');
  await refused(['HEAD:refs/heads/z'], 'a new branch whose commit removes a workflow');
  assert.equal(exists('refs/heads/z'), false, 'put back');
  git(work, 'reset', '-q', '--hard', 'HEAD~1');
  // An orphan branch holds no workflow: it brings none, as a badge publish does every day.
  git(work, 'checkout', '-q', '--orphan', 'gh-pages');
  git(work, 'rm', '-rq', '--cached', '.');
  writeFileSync(path.join(work, 'badge.svg'), '<svg/>');
  git(work, 'add', 'badge.svg');
  git(work, 'commit', '-q', '-m', 'badges');
  await client(github.port, work, 'push', '-q', 'origin', 'HEAD:refs/heads/gh-pages');
  assert.equal(exists('refs/heads/gh-pages'), true);
  // A default branch with no commit yet: every workflow a commit holds is new, and a push of that branch itself too.
  git(bare, 'symbolic-ref', 'HEAD', 'refs/heads/trunk');
  // -f: the orphan left main's files in the working tree, untracked.
  git(work, 'checkout', '-q', '-f', 'main');
  await refused(['HEAD:refs/heads/y'], 'a new branch beside a default branch with no commit');
  await refused(['HEAD:refs/heads/trunk'], 'the default branch itself, made with a workflow');
  await client(github.port, work, 'push', '-q', 'origin', 'gh-pages:refs/heads/trunk');
  assert.equal(exists('refs/heads/trunk'), true, 'the default branch made without a workflow');
  await github.close();
  assert.deepEqual(github.state.pushes.map((push) => push.ref), ['refs/tags/v1-build.4', 'refs/heads/gh-pages', 'refs/heads/trunk']);
});

test('main judges the GITHUB_TOKEN by --permissions and --addresses, and the App by the seed\'s app; one flag without the other is a usage error', async () => {
  const { repos } = repositories();
  const permissions = path.join(scratch, 'permissions.json');
  const addresses = path.join(scratch, 'addresses');
  writeFileSync(permissions, JSON.stringify({ jobs: { 'caller/Release': { contents: 'read' } } }));
  writeFileSync(addresses, `127.0.0.2 ${actContainerName('caller/Release')}\n`);
  const seed = path.join(scratch, 'app-seed.json');
  writeFileSync(seed, JSON.stringify({ app: { permissions: { contents: 'read' } } }));
  const usage = sink();
  assert.equal(await main([...flags(repos, path.join(scratch, 'judged.jsonl')), '--permissions', permissions], { stdout: sink(), stderr: usage }), 2);
  assert.match(usage.text, /--permissions FILE --addresses FILE/);
  const empty = path.join(scratch, 'no-jobs.json');
  writeFileSync(empty, '{}');
  const bad = sink();
  assert.equal(await main([...flags(repos, path.join(scratch, 'judged.jsonl')), '--permissions', empty, '--addresses', addresses, '--port', '0'], { stdout: sink(), stderr: bad }), 1);
  assert.match(bad.text, /no-jobs\.json has no "jobs" object/);
  const log = path.join(scratch, 'judged.jsonl');
  const stdout = sink();
  let stop;
  const stopped = new Promise((resolve) => { stop = resolve; });
  const done = main([...flags(repos, log), '--permissions', permissions, '--addresses', addresses, '--seed', seed, '--port', '0'], { stdout, stderr: sink(), stopped });
  await until(() => stdout.text.startsWith('ready'), 'ready');
  const port = Number(/port=(\d+)/.exec(stdout.text)[1]);
  // The test's request comes from 127.0.0.1, the loopback: not a job.
  const release = await send(port, 'api.github.com', '/repos/x/y/releases', { method: 'POST', body: JSON.stringify({ tag_name: 'v1' }) });
  const token = await send(port, 'api.github.com', '/app/installations/1/access_tokens', { method: 'POST', body: '{}' });
  const app = await send(port, 'api.github.com', '/repos/x/y/releases', {
    method: 'POST',
    headers: { authorization: `token ${JSON.parse(token.body.toString()).token}` },
    body: JSON.stringify({ tag_name: 'v2' }),
  });
  stop();
  assert.equal(await done, 0);
  assert.equal(release.status, 201);
  assert.deepEqual(JSON.parse(token.body.toString()).permissions, { contents: 'read' });
  assert.equal(app.status, 403);
  assert.deepEqual(lines(log).map((entry) => [entry.outcome, entry.job]), [['served', 'unattributed'], ['served', 'unattributed'], ['forbidden', 'the App installation token']]);
});

test('the fake listens for SIGTERM before it says ready, so a stop sent the moment it is ready ends it with 0', { timeout: 10_000 }, async () => {
  const { repos } = repositories();
  const signals = new EventEmitter();
  let listening = -1;
  const stdout = {
    write(text) {
      if (!text.startsWith('ready')) return;
      listening = signals.listenerCount('SIGTERM');
      signals.emit('SIGTERM');
    },
  };
  assert.equal(await main([...flags(repos, path.join(scratch, 'ordered.jsonl')), '--port', '0'], { stdout, stderr: sink(), signals }), 0);
  assert.equal(listening, 1, 'the SIGTERM listener was in place when ready went out');
});
