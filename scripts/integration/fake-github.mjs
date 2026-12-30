#!/usr/bin/env node
// The fake GitHub of an integration run (scripts/integration/run.sh): the
// answer to github.com, codeload.github.com, api.github.com and
// uploads.github.com inside the sealed network (docs/decisions/0027).
//
//   fake-github.mjs --repos DIR --proxy URL --log FILE --cert FILE --key FILE [--seed FILE] [--port N]
//                   [--permissions FILE --addresses FILE]
//
// It serves the bare repositories under DIR, DIR/<owner>/<repository>.git: the
// snapshot of this working tree (snapshot.sh), the fixture consumer
// (consumer.sh) and the action mirrors (mirror-actions.sh). Routed by the Host
// header:
//
// - github.com/<owner>/<repository>[.git]/info/refs, /git-upload-pack and
//   /git-receive-pack: git's smart HTTP, answered by `git http-backend`
//   (GIT_PROJECT_ROOT=DIR, GIT_HTTP_EXPORT_ALL, the Git-Protocol header as
//   GIT_PROTOCOL, so protocol v2 works, and http.receivepack on). A clone or
//   fetch needs no credentials, as for a public repository on GitHub; a push
//   does: its info/refs?service=git-receive-pack and its git-receive-pack
//   without an Authorization header holding a token (hasCredentials in
//   fake-github-api.mjs; actions/checkout's persisted `basic
//   x-access-token:<token>` is one) are GitHub's 401 with a `WWW-Authenticate:
//   Basic` challenge. On info/refs that is git's normal first exchange: git
//   with credentials in the URL or a helper asks anonymously, then again with
//   them, so it is logged as `challenged`, which fails nothing; git with none
//   fails the push itself. The receive-pack itself without them is logged as
//   `denied`, which fails the scenario. A push by a token judged by its
//   permissions (createAuthority in fake-github-api.mjs) needs `contents:
//   write`, else both are GitHub's 403, logged as `forbidden`; and one that
//   creates or moves a ref to a commit whose workflow files differ from the
//   default branch's tip, or that removes one (one under .github/workflows/
//   it adds or changes, or a removal by the move or a commit it brings;
//   workflowChange in fake-github-api.mjs, the rule the API's refs and
//   releases are held to too) needs `workflows: write`, which a GITHUB_TOKEN
//   never has: GitHub refuses it ("refusing to allow a GitHub App to create or
//   update workflow ... without `workflows` permission"), so the refs it
//   moved are put back and it is answered 403, `forbidden`. A push is recorded in the state's `pushes`, one
//   `{ repository, ref, sha }` for each ref it moved, the zero sha for a ref it
//   deleted; git itself refuses to delete the default branch.
// - github.com/<owner>/<repository>/releases/download/<tag>/<name>: for a
//   published release the state holds, its asset's bytes (the
//   browser_download_url the API gives), or a 404 when it has no asset of that
//   name; any other is forwarded to the package proxy at URL, the path, the
//   method and the Host header unchanged, which records or replays it like
//   any download (package-proxy.mjs).
// - codeload.github.com/<owner>/<repository>/tar.gz/<ref>: `git archive` of the
//   ref's commit, under the directory codeload names (codeloadDirectory), a
//   HEAD getting its headers without an archive being built (codeload).
// - api.github.com and uploads.github.com: the REST and GraphQL calls the
//   workflows make, answered from the state (fake-github-api.mjs), among them
//   the two actions/checkout asks before it clones, answered from the bare
//   repositories. --seed FILE, a scenario's github.json, is the state a run
//   starts from (initialState in fake-github-api.mjs).
// - GET /__state, on any host: the state, as JSON; with
//   `?repository=<owner>/<repository>`, that repository's flat view, its refs
//   read from the bare repository.
//
// An owner and a repository name are matched in any case, as on GitHub, and
// the repository is named as spelled on disk after (repositoryDirectory in
// fake-github-api.mjs). A repository that is not under DIR, or a ref it does
// not hold, is a 404
// (`not-found`). Anything else on any host is a 501 (`undeclared`), which
// fails the scenario (run.sh): a request a workflow makes that nothing here
// declares is never answered by accident. Git failing is a 500 (`error`).
//
// Every request is one JSON line appended to FILE, in the shape every fake
// logs: `{service: 'github', host, method, path, status, outcome}`, with a
// `reason` beside an error, and a `detail` beside an undeclared GraphQL
// request: its operation and the start of its query (graphqlDetail in
// fake-github-api.mjs). The outcomes are served, not-found, forwarded,
// abandoned (forwarded, but the client closed before the package proxy
// answered: mise gives up on a download after 30 seconds), challenged (a push's first, anonymous info/refs), denied (a receive-pack or
// an API write without credentials), forbidden (a write the token's
// permissions do not allow, with the job in `job`), undeclared and error.
//
// --permissions FILE and --addresses FILE judge the GITHUB_TOKEN by the job
// that sent it, as GitHub does (jobOf). FILE of --permissions is the
// resolver's `{ "jobs": { "<act job name>": { "<scope>": "read|write" } } }`
// (scripts/integration/permissions.mjs; a scope it leaves out is none); the
// --addresses file is run.sh's record of the containers on the cell's
// network, `ADDRESS CONTAINER-NAME` lines, the last for an address holding,
// `-` for one whose container left. act names each job's container after the
// job (actContainerName), so a request's source address names its job.
// Without the two, the GITHUB_TOKEN may write anything (the setup cell).
// An error after the answer's headers went out ends the connection instead.
//
// Once it listens it prints `ready port=N` on stdout (run.sh waits for it),
// and it stops on SIGTERM or SIGINT, exiting 0. Exit 2 is a usage error, 1 a
// certificate or seed it cannot read or a port it cannot listen on.
import { spawn } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import https from 'node:https';
import path from 'node:path';
import { pipeline } from 'node:stream';
import { buffer } from 'node:stream/consumers';
import { parseArgs } from 'node:util';
import { createHash } from 'node:crypto';
import {
  allows,
  createApi,
  createAuthority,
  graphqlDetail,
  hasCredentials,
  initialState,
  NOT_ACCESSIBLE,
  repositoryDirectory,
  repositoryName,
  repositoryView,
  untaggedName,
  workflowChange,
  workflowRefusal,
} from './fake-github-api.mjs';

export const USAGE =
  'usage: fake-github.mjs --repos DIR --proxy URL --log FILE --cert FILE --key FILE [--seed FILE] [--port N] [--permissions FILE --addresses FILE]';
// --seed FILE: the scenario's github.json; `refs` (see seedRefs) is written
// into the repositories before the fake says ready, `app` is the App's
// (createAuthority), every other key is state.
// A seeded run's head_sha of HEAD or a ref name becomes that commit (seedRuns).

/** The sha git names a ref that is not there with: a deletion's new value. */
export const ZERO_SHA = '0'.repeat(40);

/** An owner or repository name: no path separator, and no leading dot or dash. */
const NAME = '[A-Za-z0-9_][A-Za-z0-9_.-]*?';

const GIT_SERVICE = new RegExp(`^/(${NAME})/(${NAME})(?:\\.git)?/(info/refs|git-upload-pack|git-receive-pack)$`);
const RELEASE_DOWNLOAD = new RegExp(`^/${NAME}/${NAME}/releases/download/`);
const RELEASE_ASSET = new RegExp(`^/(${NAME})/(${NAME})/releases/download/(.+)/([^/]+)$`);
const CODELOAD_TARBALL = new RegExp(`^/(${NAME})/(${NAME})/tar\\.gz/([A-Za-z0-9_][A-Za-z0-9_./-]*)$`);

/**
 * Whether PATHNAME has a dot segment, `.` or `..`, plain or percent-encoded
 * (`%2e`), between slashes or backslashes: a URL parser resolves one (the
 * WHATWG URL takes `%2e` for a dot and a backslash for a slash in an https
 * URL), so a path that holds one may end up somewhere other than it says.
 */
export function hasDotSegment(pathname) {
  return pathname.split(/[\\/]/).some((segment) => /^(\.|%2e){1,2}$/i.test(segment));
}

/**
 * The name act 0.2.99 gives the container of the job act's log calls JOB
 * (its `job` field, `caller/Checks/Code`): createContainerName("act",
 * RunContext.String()) in nektos/act's pkg/runner/run_context.go, each
 * character that is not a letter or a digit a dash, `--` made `-` once, the
 * first 63 characters without dashes at either end, then a dash and the
 * SHA-256 of the whole. Checked against the containers of a real run
 * (`act-caller-Checks-Secrets-c84d161e...`).
 */
export function actContainerName(job) {
  const name = `act-${job}`.replace(/[^a-zA-Z0-9]/g, '-').replaceAll('--', '-');
  const hash = createHash('sha256').update(name).digest('hex');
  return `${name.slice(0, 63).replace(/^-+|-+$/g, '')}-${hash}`;
}

/** The milliseconds jobOf waits for an address it does not know yet to be recorded, and between looks. */
export const ADDRESS_WAIT = 15_000;
export const ADDRESS_POLL = 250;
/** The milliseconds a refused write's address has to turn out to be another job's (movedOn in fake-github-api.mjs). */
export const ADDRESS_SETTLE = 5_000;

/**
 * Judge the GITHUB_TOKEN by the job that sent it: a function from a request
 * to `{ who, permissions }` (createAuthority in fake-github-api.mjs). JOBS is
 * the resolver's `jobs`; READ(ADDRESSES, 'utf8'), the addresses file's text (run.sh's
 * `ADDRESS CONTAINER-NAME` lines, the last for an address holding, `-` for a
 * container that left). The request's source address names its container,
 * and a job's container its job (actContainerName):
 *
 * - a job's container: that job's permissions (`workflows` left out: a
 *   GITHUB_TOKEN never has it);
 * - another `act-` container, a job no permissions name: none, so every write
 *   is forbidden, never passed;
 * - any other container on the network (act's own, a fake) or the loopback
 *   (the harness, through `docker exec`): not a job, so `unattributed`, every
 *   write allowed;
 * - an address not recorded: looked for again every POLL ms for WAIT ms (a
 *   job's first write can come before run.sh has written its line); still
 *   not there, none, forbidden: it may be a job's.
 */
export function jobOf({ jobs, addresses, read = readFileSync, wait = ADDRESS_WAIT, poll = ADDRESS_POLL, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) }) {
  const byContainer = new Map(
    Object.entries(jobs).map(([job, permissions]) => {
      const { workflows, ...own } = permissions ?? {};
      return [actContainerName(job.trimEnd()), { who: job.trimEnd(), permissions: own }];
    }),
  );
  const containerAt = (address) => {
    let text = '';
    try {
      text = read(addresses, 'utf8');
    } catch {
      // Not written yet: nothing recorded.
    }
    let name;
    for (const line of text.split('\n')) {
      const [at, container] = line.trim().split(/\s+/);
      if (at === address) name = container;
    }
    return name === '-' ? undefined : name;
  };
  return async (req) => {
    const address = String(req.socket?.remoteAddress ?? '').replace(/^::ffff:/, '');
    if (/^127\./.test(address) || address === '::1') return { who: 'unattributed', permissions: null };
    let name = containerAt(address);
    for (let waited = 0; !name && waited < wait; waited += poll) {
      await sleep(poll);
      name = containerAt(address);
    }
    if (!name) return { who: `an address no container was recorded at (${address || 'none'})`, permissions: {} };
    if (byContainer.has(name)) return byContainer.get(name);
    if (name.startsWith('act-')) return { who: `the act container ${name}, of no job the permissions name`, permissions: {} };
    return { who: 'unattributed', permissions: null };
  };
}

/** Does nothing; a stream callback or error listener whose outcome is handled elsewhere. */
function ignore() {}

/** The host a Host header names, without its port, in lower case; empty when there is none. */
function hostOf(header = '') {
  return header.replace(/:\d+$/, '').toLowerCase();
}

/** Answer RES with STATUS and the text BODY. */
function reply(res, status, body) {
  res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8', 'content-length': Buffer.byteLength(body) });
  res.end(body);
}

/** Answer RES with STATUS and VALUE as JSON. */
function replyJson(res, status, value) {
  const body = JSON.stringify(value);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(body) });
  res.end(body);
}

/**
 * Run GIT with ARGS in CWD, INPUT on its stdin; resolves to `{ code, stdout,
 * stderr }`, stdout a Buffer, once it has exited, and rejects only when it
 * cannot be started.
 */
function runGit(git, args, { cwd, env = process.env, input = Buffer.alloc(0) }) {
  return new Promise((resolve, reject) => {
    const child = spawn(git, args, { cwd, env });
    const out = [];
    const err = [];
    child.stdout.on('data', (chunk) => out.push(chunk));
    child.stderr.on('data', (chunk) => err.push(chunk));
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, stdout: Buffer.concat(out), stderr: Buffer.concat(err).toString().trim() }));
    child.stdin.on('error', ignore);
    child.stdin.end(input);
  });
}

/** RESULT's stdout as trimmed text; throws, naming the command and what git said, when it failed. */
function succeeded(result, what) {
  if (result.code !== 0) throw new Error(`git ${what} exited ${result.code}: ${result.stderr}`);
  return result.stdout.toString().trim();
}

/**
 * The commands of a receive-pack request BODY: `{ ref, sha, old }` for each
 * `<old> <new> <ref>` pkt-line before the flush, sha being the new value. A
 * `shallow` line is skipped; anything that is not a pkt-line ends the list.
 * git sends a push uncompressed, so BODY is read as it came.
 */
export function pushedRefs(body) {
  const commands = [];
  let offset = 0;
  while (offset + 4 <= body.length) {
    const size = Number.parseInt(body.toString('latin1', offset, offset + 4), 16);
    if (!(size > 4)) break;
    const line = body.toString('latin1', offset + 4, offset + size).split('\0')[0];
    const command = /^([0-9a-f]{40}) ([0-9a-f]{40}) (\S+)/.exec(line);
    if (command) commands.push({ ref: command[3], sha: command[2], old: command[1] });
    offset += size;
  }
  return commands;
}

/**
 * The output of a CGI program, OUTPUT, as `{ status, headers, body }`: the
 * header lines up to the blank line, a `Status:` among them giving the status
 * (200 without one). Throws when there is no blank line.
 */
function cgiAnswer(output) {
  const end = output.indexOf('\r\n\r\n');
  if (end < 0) throw new Error(`git http-backend wrote no CGI header: ${output.toString('latin1', 0, 200)}`);
  const headers = {};
  let status = 200;
  for (const line of output.toString('latin1', 0, end).split('\r\n')) {
    const colon = line.indexOf(':');
    const name = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    if (name === 'status') status = Number.parseInt(value, 10);
    else headers[name] = value;
  }
  return { status, headers, body: output.subarray(end + 4) };
}

/**
 * The request handler of the fake GitHub.
 *
 * - REPOSDIR: the bare repositories, REPOSDIR/<owner>/<repository>.git.
 * - PROXYURL: the package proxy, `https://<address>[:port]`, which release
 *   downloads are forwarded to; PROXYCA replaces the authorities trusted for
 *   it when given (the tests' own; in a run, NODE_EXTRA_CA_CERTS holds the
 *   test authority).
 * - LOG gets one entry per request; STATE is kept here and answered at
 *   /__state, `pushes` growing with each push.
 * - GIT: the git it runs (the tests' stand-ins).
 */
export function createFakeGitHub({ reposDir, proxyUrl, proxyCa, log, state, git = 'git', authority = createAuthority() }) {
  // An owner and a repository name in any case, a whole name alone
  // (repositoryDirectory in fake-github-api.mjs): every host resolves its
  // repository here, and names it canonically after (repositoryName).
  const repository = (owner, name) => repositoryDirectory(reposDir, owner, name);
  const api = createApi(state, log, { repository, git: (dir, args) => runGit(git, args, { cwd: dir }), authority });

  return (req, res) => {
    const host = hostOf(req.headers.host);
    const queryAt = req.url.indexOf('?');
    const pathname = queryAt < 0 ? req.url : req.url.slice(0, queryAt);
    const query = queryAt < 0 ? '' : req.url.slice(queryAt + 1);
    const note = (status, outcome, extra = {}) => {
      log({ service: 'github', host, method: req.method, path: req.url, status, outcome, ...extra });
    };
    const notFound = (message) => {
      reply(res, 404, message);
      note(404, 'not-found');
    };
    const route = { req, res, note, notFound, pathname, query, repository, reposDir, git, state, authority };
    let handled;
    if (req.method === 'GET' && pathname === '/__state') {
      handled = serveState(route);
    } else if (host === 'github.com') {
      handled = github(route, proxyUrl, proxyCa);
    } else if (host === 'codeload.github.com') {
      handled = codeload(route);
    } else if (host === 'api.github.com' || host === 'uploads.github.com') {
      handled = buffer(req).then((body) => {
        route.body = body;
        return api(req, res, body);
      }, () => true);
    }
    (handled ?? Promise.resolve(false))
      .then(
        (answered) => {
          if (answered === false) {
            reply(res, 501, `not declared: ${req.method} ${host}${req.url} - the fake GitHub answers git, codeload, release downloads and the routes in scripts/integration/fake-github-api.mjs`);
            // An undeclared GraphQL request names its operation: every one shares the one path.
            note(501, 'undeclared', route.body && pathname === '/graphql' ? { detail: graphqlDetail(route.body) } : {});
          }
        },
        (error) => {
          // Failing after the headers went out (writing the log line), there
          // is no status left to give: the connection ends.
          if (res.headersSent) return res.destroy();
          reply(res, 500, `the fake GitHub failed: ${error.message}`);
          note(500, 'error', { reason: error.message });
        },
      )
      // The log itself failing never takes the server down with it.
      .catch(() => res.destroy());
  };
}

const STATE_REPOSITORY = new RegExp(`^(${NAME})/(${NAME})$`);

/**
 * GET /__state: the whole state, or with `?repository=<owner>/<repository>`
 * that repository's flat view, its refs read from the bare repository
 * (repositoryView in fake-github-api.mjs); a repository not there is a 404.
 */
async function serveState(route) {
  const wanted = new URLSearchParams(route.query).get('repository');
  if (wanted === null) {
    replyJson(route.res, 200, route.state);
    route.note(200, 'served');
    return true;
  }
  const named = STATE_REPOSITORY.exec(wanted);
  const dir = named && route.repository(named[1], named[2]);
  if (!dir) {
    route.notFound(`Repository not found: ${wanted}`);
    return true;
  }
  const listing = succeeded(await runGit(route.git, ['for-each-ref', '--format=%(objectname) %(refname)'], { cwd: dir }), 'for-each-ref');
  const refs = Object.fromEntries(listing.split('\n').filter(Boolean).map((line) => {
    const [sha, ref] = line.split(' ');
    return [ref.replace(/^refs\//, ''), sha];
  }));
  replyJson(route.res, 200, repositoryView(route.state, repositoryName(dir), refs));
  route.note(200, 'served');
  return true;
}

/**
 * A release download of a published release the state holds, the
 * browser_download_url the API gives for an asset a job uploaded: the
 * asset's bytes (its headers alone for a HEAD), or a 404 when the release
 * has no asset of that name, as on GitHub. A draft's download names its
 * untagged form (untaggedName in fake-github-api.mjs), which is a 404: a
 * draft's asset is fetched through the API, as gh does, the browser URL
 * serving no one who is not signed in to the web. The repository is matched
 * in any case. False for any other download, which is the package proxy's:
 * a release of the real github.com, or a path whose escapes do not decode.
 */
function releaseAsset(route) {
  const match = RELEASE_ASSET.exec(route.pathname);
  if (!match) return false;
  let tag;
  let name;
  try {
    tag = decodeURIComponent(match[3]);
    name = decodeURIComponent(match[4]);
  } catch {
    return false;
  }
  const dir = route.repository(match[1], match[2]);
  const repository = dir ? repositoryName(dir) : `${match[1]}/${match[2]}`;
  const mine = route.state.releases.filter((item) => item.repository === repository);
  if (mine.some((item) => item.draft && untaggedName(item) === tag)) {
    route.notFound('Not Found');
    return true;
  }
  const release = mine.find((item) => item.tag_name === tag && !item.draft);
  if (!release) return false;
  const asset = (release.assets ?? []).find((item) => item.name === name);
  if (!asset) {
    route.notFound('Not Found');
    return true;
  }
  const data = Buffer.from(asset.data ?? '', 'base64');
  route.res.writeHead(200, { 'content-type': asset.content_type ?? 'application/octet-stream', 'content-length': data.length });
  route.res.end(route.req.method === 'HEAD' ? undefined : data);
  route.note(200, 'served');
  return true;
}

/**
 * github.com: git's smart HTTP and the release downloads; false for anything
 * else. A release download with a dot segment is not one: forwarded, the
 * proxy's URL would resolve it out of /releases/download/.
 */
async function github(route, proxyUrl, proxyCa) {
  const { req, pathname } = route;
  if (RELEASE_DOWNLOAD.test(pathname) && !hasDotSegment(pathname)) {
    if (!releaseAsset(route)) forward(route, proxyUrl, proxyCa);
    return true;
  }
  const match = GIT_SERVICE.exec(pathname);
  if (!match) return false;
  const [, owner, name, service] = match;
  const dir = route.repository(owner, name);
  if (!dir) {
    route.notFound(`Repository not found: ${owner}/${name}`);
    return true;
  }
  // The repository as spelled on disk: http-backend finds it under
  // GIT_PROJECT_ROOT by that name alone, on a filesystem that minds case.
  const repository = repositoryName(dir);
  const pushing = service === 'git-receive-pack' || new URLSearchParams(route.query).get('service') === 'git-receive-pack';
  if (pushing && !hasCredentials(req.headers.authorization)) {
    req.resume();
    route.res.writeHead(401, { 'www-authenticate': 'Basic realm="GitHub"', 'content-type': 'text/plain; charset=utf-8', 'content-length': 0 });
    route.res.end();
    route.note(401, service === 'info/refs' ? 'challenged' : 'denied');
    return true;
  }
  let grant = pushing ? await route.authority.judge(req) : null;
  if (grant && !allows(grant.permissions, 'contents') && (await route.authority.movedOn(req, grant.who))) grant = await route.authority.judge(req);
  if (grant && !allows(grant.permissions, 'contents')) {
    req.resume();
    forbid(route, grant, `${grant.who} has no contents: write`, JSON.stringify(NOT_ACCESSIBLE));
    return true;
  }
  let body;
  try {
    body = await buffer(req);
  } catch {
    return true;
  }
  const env = {
    ...process.env,
    GIT_PROJECT_ROOT: route.reposDir,
    GIT_HTTP_EXPORT_ALL: '1',
    PATH_INFO: `/${repository}.git/${service}`,
    QUERY_STRING: route.query,
    REQUEST_METHOD: req.method,
    CONTENT_TYPE: req.headers['content-type'] ?? '',
    CONTENT_LENGTH: String(body.length),
    HTTP_CONTENT_ENCODING: req.headers['content-encoding'] ?? '',
    GIT_PROTOCOL: req.headers['git-protocol'] ?? '',
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: 'http.receivepack',
    GIT_CONFIG_VALUE_0: 'true',
  };
  const result = await runGit(route.git, ['http-backend'], { cwd: dir, env, input: body });
  // A receive-pack that fails after it has moved refs (a post-receive step,
  // a broken answer) still moved them: they are recorded before the failure
  // is answered, so the pushes say what the repository holds.
  const commands = service === 'git-receive-pack' ? pushedRefs(body) : [];
  const workflow = grant && !allows(grant.permissions, 'workflows') ? await changedWorkflow(route, dir, commands) : null;
  if (workflow) {
    await putBack(route, dir, commands);
    const message = workflowRefusal(workflow);
    forbid(route, grant, `${grant.who}: ${message}`, message);
    return true;
  }
  if (service === 'git-receive-pack') await recordPushes(route, dir, repository, commands);
  succeeded(result, 'http-backend');
  const answer = cgiAnswer(result.stdout);
  route.res.writeHead(answer.status, { ...answer.headers, 'content-length': answer.body.length });
  route.res.end(answer.body);
  // A judged push names its job, as a judged API write does; a fetch judges none.
  route.note(answer.status, 'served', grant ? { job: grant.who } : {});
  return true;
}

/** Answer a push GRANT may not make 403 with TEXT, logged as `forbidden` with DETAIL. */
function forbid(route, grant, detail, text) {
  route.res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8', 'content-length': Buffer.byteLength(text) });
  route.res.end(text);
  route.note(403, 'forbidden', { job: grant.who, detail });
}

/**
 * The first workflow file a ref of COMMANDS, a push into DIR, is created or
 * moved to against GitHub's workflows rule (workflowChange in
 * fake-github-api.mjs): one its commit adds or changes against the default
 * branch's tip, one it removes against the ref's old value, or one a commit
 * the push brings removes; or null. The push has already moved the refs, so
 * the tip is the one before it (the default branch's old value when the push
 * moved it), and a commit the push brings is one no ref but the push's own
 * holds, nor any ref's old value. A deleted ref brings none.
 */
async function changedWorkflow(route, dir, commands) {
  const git = (cwd, args) => runGit(route.git, args, { cwd });
  const defaultBranch = succeeded(await git(dir, ['symbolic-ref', 'HEAD']), 'symbolic-ref');
  const moved = commands.find((command) => command.ref === defaultBranch);
  const current = moved ? null : await git(dir, ['rev-parse', '--verify', '--quiet', `${defaultBranch}^{commit}`]);
  const before = moved ? moved.old : current.code === 0 ? current.stdout.toString().trim() : ZERO_SHA;
  const tip = before === ZERO_SHA ? null : before;
  const refs = commands.map((command) => command.ref);
  const held = commands.map((command) => command.old).filter((old) => old !== ZERO_SHA);
  for (const { sha, old } of commands) {
    if (sha === ZERO_SHA) continue;
    const file = await workflowChange(git, dir, sha, tip, { old: old === ZERO_SHA ? null : old, moved: refs, held });
    if (file) return file;
  }
  return null;
}

/** Put each ref of COMMANDS in DIR back where it was before the push: deleted when it was not there. */
async function putBack(route, dir, commands) {
  for (const { ref, old } of commands) {
    const args = old === ZERO_SHA ? ['update-ref', '-d', ref] : ['update-ref', ref, old];
    succeeded(await runGit(route.git, args, { cwd: dir }), 'update-ref');
  }
}

/**
 * Add to the state's pushes each of COMMANDS the repository in DIR now holds:
 * a ref at its new sha, or gone for a deletion. A command the repository
 * refused (a hook, a rule) left the ref where it was, and is not a push.
 */
async function recordPushes(route, dir, repository, commands) {
  const listing = succeeded(await runGit(route.git, ['for-each-ref', '--format=%(objectname) %(refname)'], { cwd: dir }), 'for-each-ref');
  const refs = new Map(listing.split('\n').filter(Boolean).map((line) => line.split(' ').reverse()));
  for (const { ref, sha } of commands) {
    if ((refs.get(ref) ?? ZERO_SHA) === sha) route.state.pushes.push({ repository, ref, sha });
  }
}

/**
 * Forward the request to the package proxy, the path, method and Host
 * unchanged, and pass its answer back. A client that closed before the answer
 * came gets none: the answer is read to its end, so the proxy still stores it,
 * and the fake goes on serving (piping into the closed response throws).
 */
function forward({ req, res, note }, proxyUrl, proxyCa) {
  const failed = (error) => {
    reply(res, 502, `could not reach the package proxy at ${proxyUrl}: ${error.message}`);
    note(502, 'error', { reason: error.message });
  };
  const upstream = https.request(
    new URL(req.url, proxyUrl),
    { method: req.method, headers: req.headers, ca: proxyCa, servername: hostOf(req.headers.host) },
    (answer) => {
      upstream.off('error', failed).on('error', ignore);
      if (res.destroyed) {
        answer.resume();
        note(answer.statusCode, 'abandoned', { reason: 'the client closed before the package proxy answered' });
        return;
      }
      res.writeHead(answer.statusCode, answer.headers);
      pipeline(answer, res, ignore);
      note(answer.statusCode, 'forwarded');
    },
  );
  upstream.on('error', failed);
  pipeline(req, upstream, ignore);
}

/**
 * codeload.github.com: the tarball of a ref, or for a HEAD (pnpm asks one
 * before it fetches) its headers alone; false for anything else. A HEAD builds
 * no archive and, like codeload's, carries no length: pnpm 12 waits on it for
 * only five to ten seconds, whatever its fetch timeout, and past that resolves
 * the package through git instead (`git+https://github.com/...` in
 * pnpm-lock.yaml, which fix-tooling-pin refuses), and `git archive` of the
 * snapshot on a loaded machine took longer than that.
 */
async function codeload(route) {
  const match = CODELOAD_TARBALL.exec(route.pathname);
  if (!['GET', 'HEAD'].includes(route.req.method) || !match) return false;
  const [, owner, name, ref] = match;
  const dir = route.repository(owner, name);
  const resolved = dir && (await runGit(route.git, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], { cwd: dir }));
  if (!resolved || resolved.code !== 0) {
    route.notFound(`not found: ${owner}/${name} at ${ref}`);
    return true;
  }
  const commit = resolved.stdout.toString().trim();
  // codeload names the directory after the repository as created, whatever the URL's case.
  const top = await codeloadDirectory(route, dir, path.basename(dir, '.git'), ref, commit);
  const headers = { 'content-type': 'application/x-gzip', 'content-disposition': `attachment; filename=${top}.tar.gz` };
  if (route.req.method === 'HEAD') {
    route.res.writeHead(200, headers);
    route.res.end();
    route.note(200, 'served');
    return true;
  }
  const archive = await runGit(route.git, ['archive', '--format=tar.gz', `--prefix=${top}/`, commit], { cwd: dir });
  succeeded(archive, 'archive');
  route.res.writeHead(200, { ...headers, 'content-length': archive.stdout.length });
  route.res.end(archive.stdout);
  route.note(200, 'served');
  return true;
}

/**
 * The directory codeload puts a tarball of REF under: `<repository>-<tag>` for
 * a tag, without its leading `v` (`v1.2.0` gives `r-1.2.0`), `<repository>-<branch>`
 * for a branch, its slashes as dashes, and `<repository>-<sha>` for a commit,
 * the full COMMIT. REF may be qualified (`refs/tags/v1`); a tag wins over a
 * branch of the same name, as in git.
 */
async function codeloadDirectory(route, dir, name, ref, commit) {
  const exists = async (full) => (await runGit(route.git, ['show-ref', '--verify', '--quiet', full], { cwd: dir })).code === 0;
  const short = ref.replace(/^refs\/(tags|heads)\//, '');
  const tag = ref.startsWith('refs/tags/') || (!ref.startsWith('refs/heads/') && (await exists(`refs/tags/${short}`)));
  if (tag) return `${name}-${short.replace(/^v(?=\d)/, '')}`;
  if (ref.startsWith('refs/heads/') || (await exists(`refs/heads/${short}`))) return `${name}-${short.replaceAll('/', '-')}`;
  return `${name}-${commit}`;
}

/**
 * Write a seed's REFS into the bare repositories under REPOSDIR: REFS is
 * `{ "<owner>/<repository>": { "tags/v1.2.3": "<sha, ref or HEAD>" } }`, each
 * ref name checked with check-ref-format and set with update-ref to the commit
 * its target resolves to. Throws, naming the repository and the ref, on a
 * repository that is not there, a name that is not a ref, or a target that
 * does not resolve.
 */
export async function seedRefs(reposDir, refs, git = 'git') {
  for (const [repository, wanted] of Object.entries(refs)) {
    const named = STATE_REPOSITORY.exec(repository);
    const dir = named && repositoryDirectory(reposDir, named[1], named[2]);
    if (!dir) throw new Error(`the seed's refs name ${repository}, which is not a repository under ${reposDir}`);
    for (const [ref, target] of Object.entries(wanted)) {
      const full = `refs/${ref}`;
      if ((await runGit(git, ['check-ref-format', full], { cwd: dir })).code !== 0) {
        throw new Error(`the seed's ref ${ref} in ${repository} is not a ref name`);
      }
      const sha = succeeded(await runGit(git, ['rev-parse', '--verify', '--quiet', `${target}^{commit}`], { cwd: dir }), `rev-parse ${target} in ${repository}`);
      succeeded(await runGit(git, ['update-ref', full, sha], { cwd: dir }), `update-ref ${full} in ${repository}`);
    }
  }
}

/**
 * RUNS with each head_sha that is not a hexadecimal commit (HEAD, a branch or
 * a tag name) replaced by the commit it resolves to in the run's repository
 * under REPOSDIR, so a check that matches a run to the consumer's commit finds
 * it. Throws, naming the run and the value, on one that does not resolve.
 */
export async function seedRuns(reposDir, runs, git = 'git') {
  const resolved = [];
  for (const run of runs) {
    const named = STATE_REPOSITORY.exec(String(run.repository));
    const dir = named && repositoryDirectory(reposDir, named[1], named[2]);
    if (typeof run.head_sha !== 'string' || /^[0-9a-f]{7,64}$/i.test(run.head_sha)) {
      resolved.push(run);
      continue;
    }
    const found = dir
      ? await runGit(git, ['rev-parse', '--verify', '--quiet', `${run.head_sha}^{commit}`], { cwd: dir })
      : { code: 1 };
    if (found.code !== 0) throw new Error(`the seed's run ${run.id} has head_sha ${run.head_sha}, which does not resolve in ${run.repository}`);
    resolved.push({ ...run, head_sha: found.stdout.toString().trim() });
  }
  return resolved;
}

/**
 * A promise that resolves on the first SIGTERM or SIGINT SIGNALS emits. Made
 * before the ready line goes out: a stop sent the moment a caller reads it
 * would otherwise find no listener, and the default action kills the process.
 */
function whenSignalled(signals) {
  return new Promise((resolve) => {
    signals.once('SIGTERM', resolve);
    signals.once('SIGINT', resolve);
  });
}

/** A port number from the command line, or null for one that is not. */
function port(value) {
  const number = /^\d+$/.test(value) ? Number(value) : -1;
  return number >= 0 && number <= 65535 ? number : null;
}

/**
 * The whole program, resolving to its exit code once it stops. Its streams,
 * the log writer and the stop signal arrive through the second argument, so
 * the tests reach every path in-process.
 */
export async function main(argv, { stdout = process.stdout, stderr = process.stderr, append = appendFileSync, stopped, signals = process } = {}) {
  let values;
  try {
    ({ values } = parseArgs({
      args: argv,
      options: {
        repos: { type: 'string' },
        proxy: { type: 'string' },
        log: { type: 'string' },
        cert: { type: 'string' },
        key: { type: 'string' },
        seed: { type: 'string' },
        port: { type: 'string', default: '443' },
        permissions: { type: 'string' },
        addresses: { type: 'string' },
      },
    }));
  } catch (error) {
    stderr.write(`${error.message}\n${USAGE}\n`);
    return 2;
  }
  const listenPort = port(values.port);
  const complete = values.repos && values.proxy && values.log && values.cert && values.key;
  if (!complete || listenPort === null || !URL.canParse(values.proxy) || !values.permissions !== !values.addresses) {
    stderr.write(`${USAGE}\n`);
    return 2;
  }
  const file = values.log;
  let server;
  try {
    const { refs = {}, app = {}, ...collections } = values.seed ? JSON.parse(readFileSync(values.seed, 'utf8')) : {};
    let judgeJob;
    if (values.permissions) {
      const { jobs } = JSON.parse(readFileSync(values.permissions, 'utf8'));
      if (typeof jobs !== 'object' || jobs === null) throw new Error(`${values.permissions} has no "jobs" object`);
      judgeJob = jobOf({ jobs, addresses: values.addresses });
    }
    await seedRefs(values.repos, refs);
    if (Array.isArray(collections.runs)) collections.runs = await seedRuns(values.repos, collections.runs);
    const handler = createFakeGitHub({
      reposDir: values.repos,
      proxyUrl: values.proxy,
      log: (entry) => append(file, `${JSON.stringify(entry)}\n`),
      state: initialState(collections),
      authority: createAuthority({ jobOf: judgeJob, app, settle: ADDRESS_SETTLE }),
    });
    server = https.createServer({ cert: readFileSync(values.cert), key: readFileSync(values.key) }, handler);
  } catch (error) {
    stderr.write(`fake-github: ${error.message}\n`);
    return 1;
  }
  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(listenPort, '0.0.0.0', resolve);
    });
  } catch (error) {
    stderr.write(`fake-github: could not listen on port ${listenPort}: ${error.message}\n`);
    return 1;
  }
  const stop = stopped ?? whenSignalled(signals);
  stdout.write(`ready port=${server.address().port}\n`);
  await stop;
  await new Promise((resolve) => {
    server.close(() => resolve());
    server.closeAllConnections();
  });
  return 0;
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2));
