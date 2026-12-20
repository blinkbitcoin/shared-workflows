// scripts/integration/package-proxy.mjs: the package proxy of an integration
// run, which answers as the package registries inside the sealed network,
// recording the real answers once (--mode record), adding only what a
// recording lacks (--mode record-missing), and replaying them afterwards
// (--mode replay); a run's proxies share marks of what they fetched
// (--checked-for), so another cell's proxy answers those from the store.
//
// Covered here: the cache key (the method, the host, the path with its query
// string and the Accept, lower-cased and without the whitespace around commas
// and semicolons, so npm's abbreviated and full documents are kept apart and a
// respelled Accept hits the same entry); an abbreviated or `*/*` registry.npmjs.org
// metadata request recorded only in full replayed from the full document, by
// GET or HEAD, never the other way round nor for another host; the Accept and
// the key on every recorded, recorded-earlier and missed log line; a recorded answer replayed byte for byte, with its status and
// headers but without `date`, `set-cookie` or hop-by-hop headers, and its
// content-length the stored body's size; a HEAD answer; a 404 recorded and
// replayed, and a 410; a 401, 403, 408 or 429 passed through, logged as an
// upstream error and never stored, to its waiters too; an entry that cannot be
// written dropping the upstream at once; a recording refreshing an older one; one recording asking upstream once
// per entry (a request while it records waits for it, a later one is answered
// from it and logged `recorded-earlier`, a positional POST in each client's
// order; one that stored nothing leaves the next to ask again; an entry lost or not
// whole asked for again; two proxies on one cache, and a reader racing a
// writer, never seeing half an entry); an entry short of its Content-Length a replay miss; a replay miss (599, naming
// the request and the command that records it); a host off the allow list
// (403, denied, in both modes, upstream never asked); github.com answered for
// its release downloads alone (followed to the asset host and stored under the
// first key), any other github.com path denied, asked or reached by a
// redirect, in both modes; storage.googleapis.com answered for Chrome for
// Testing alone; a target with dot segments, plain or encoded, or
// one a URL would rewrite, denied for every host in both modes; well-formed
// percent-encoding a URL keeps (npm's `@scope%2fname`, `%20`, escaped UTF-8)
// forwarded, and a malformed escape, an encoded separator hiding a dot
// segment, and on a host whose paths are limited any encoded separator,
// denied; a redirect
// whose Location's path carries them denied (one whose query or fragment does,
// followed); an upstream 5xx passed
// through with its status and body and not stored; an upstream that cannot be
// reached (502); an answer cut short (no entry, no temporary file); a client
// that goes away before its request is read; a redirect followed to an allowed
// host and stored under the first key, a 303 turning into a GET, a redirect to
// a host off the list refused and logged under that host, one that is not a
// URL, a redirect without a location kept as it is, and too many redirects;
// Authorization and Cookie kept on a redirect to the same host, dropped for
// another; a target in absolute form or `*` denied;
// the request headers forwarded (the client's own, minus hop-by-hop,
// conditional and range headers, asking for the body unencoded) and a POST
// body; a transient upstream failure tried again (a lookup timeout, a refused
// connection, for any method; a reset and a 502, 503 or 504 for a GET or a
// HEAD alone), its last failure answered and naming the tries, and a lasting
// one (ENOTFOUND) never retried; a corrupt or unreadable entry counted as a miss; two recordings of
// one key at once leaving one whole entry. Then the upstream side: the
// resolver lookup (one address and all of them, against the resolver sink's
// DNS, and a failed lookup; each host asked once per TTL, a failure never
// kept), and the HTTPS fetch against a real TLS server
// (the server name sent, the body as it came over the wire, a POST body, a
// refused connection, an upstream that never answers). And every way out of
// main (the temporary entries a killed recording left swept at startup,
// fresh ones and real entries kept; usage errors, a bad --upstream-dns, an unreadable certificate, a port
// it cannot bind, a clean stop in replay and in record mode), plus the
// program run as a program and stopped with SIGTERM.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { Resolver } from 'node:dns/promises';
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PassThrough, Readable } from 'node:stream';
import { buffer } from 'node:stream/consumers';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import {
  ABBREVIATED_METADATA,
  FULL_METADATA,
  LISTINGS,
  LOOKUP_TTL_MS,
  MAX_REDIRECTS,
  RETRY_DELAYS_MS,
  USAGE,
  cacheKey,
  canonicalBody,
  canonicalJson,
  changesUpstream,
  TEMPORARY_MAX_AGE_MS,
  UNCHANGING_HOSTS,
  createPackageProxy,
  inLiveOrder,
  main,
  normalAccept,
  readEntry,
  recordedTufExpiry,
  resolverLookup,
  storedStatus,
  sweepTemporaries,
  upstreamFetch,
} from '../scripts/integration/package-proxy.mjs';
import { startSink } from '../scripts/integration/resolver-sink.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = path.join(ROOT, 'scripts/integration/package-proxy.mjs');
const TEST_CA = path.join(ROOT, 'scripts/integration/test-ca.sh');

const scratch = mkdtempSync(path.join(tmpdir(), 'package-proxy-'));
after(() => rmSync(scratch, { recursive: true, force: true }));

const ALLOW = ['registry.npmjs.org', 'nodejs.org', 'repo1.maven.org'];
const MISS = (method, where) => `not recorded: ${method} ${where} - run make test-integration ARGS=--record-missing`;

// The test authority and a server certificate for the hosts the TLS tests use,
// made by the run's own script.
const caDir = path.join(scratch, 'ca');
let tlsFiles;
before(() => {
  execFileSync('bash', [TEST_CA, caDir, 'registry.npmjs.org', 'nodejs.org', 'api.osv.dev'], { stdio: 'pipe' });
  tlsFiles = {
    ca: readFileSync(path.join(caDir, 'ca.pem')),
    cert: readFileSync(path.join(caDir, 'server.pem')),
    key: readFileSync(path.join(caDir, 'server-key.pem')),
  };
});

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

/** The JSON lines in FILE, parsed. */
function lines(file) {
  return readFileSync(file, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line));
}

/** A fresh cache directory of its own. */
let caches = 0;
function cacheDir() {
  caches += 1;
  const dir = path.join(scratch, `cache-${caches}`);
  mkdirSync(dir, { recursive: true });
  return dir;
}

/**
 * A stand-in upstream: ROUTES maps `METHOD URL` (or just URL, for any method)
 * to an answer `{ status, headers, body }`, or to a function of the request
 * returning one; anything else is a 404. `calls` keeps every request.
 */
function upstream(routes = {}) {
  const calls = [];
  const fetchImpl = async (request) => {
    calls.push(request);
    let route = routes[`${request.method} ${request.url}`] ?? routes[request.url];
    if (typeof route === 'function') route = await route(request);
    route ??= { status: 404, headers: { 'content-type': 'text/plain' }, body: 'not found' };
    const body = route.body instanceof Readable ? route.body : Readable.from([Buffer.from(route.body ?? '')]);
    return { status: route.status ?? 200, headers: route.headers ?? {}, body };
  };
  return { calls, fetchImpl };
}

/**
 * A proxy in MODE over plain HTTP (retrying nothing unless RETRYDELAYS says so) on loopback, logging into an array. A client
 * told the length of an answer has it all before the proxy has stored and
 * logged it, so `close` first waits until every request it took is logged
 * (`settle: false` for a request that is never logged). `taken()` counts the
 * requests the server has handed to the proxy, and `idle()` resolves once
 * every answer begun so far has ended (the handler's own).
 */
async function proxy(mode, { dir = cacheDir(), fetchImpl = upstream().fetchImpl, allow = ALLOW, retryDelays = [], missedDir, snapshotCommit, checkedDir } = {}) {
  const entries = [];
  const handler = createPackageProxy({ allow, mode, cacheDir: dir, log: (entry) => entries.push(entry), fetchImpl, retryDelays, missedDir, snapshotCommit, checkedDir });
  let taken = 0;
  const server = http.createServer((req, res) => {
    taken += 1;
    handler(req, res);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const close = async ({ settle = true } = {}) => {
    if (settle) {
      await until(() => entries.length >= taken, 'every request to be logged');
      // An answer goes on after its log line: its mark for the run's other proxies.
      await handler.idle();
    }
    await new Promise((resolve) => { server.closeAllConnections(); server.close(() => resolve()); });
  };
  return { port: server.address().port, close, entries, dir, taken: () => taken, idle: handler.idle };
}

/**
 * Send a request through PORT as HOST asks for it; resolves to
 * `{ status, headers, body }`, or `{ error }` when the connection breaks.
 */
function send(port, host, target, { method = 'GET', headers = {}, body, secure } = {}) {
  return new Promise((resolve) => {
    const options = { host: '127.0.0.1', port, path: target, method, headers: { host, ...headers }, agent: false };
    const transport = secure ? https : http;
    if (secure) Object.assign(options, { ca: tlsFiles.ca, servername: host });
    const request = transport.request(options, (response) => {
      const chunks = [];
      response.on('data', (chunk) => chunks.push(chunk));
      response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, body: Buffer.concat(chunks) }));
      response.on('error', (error) => resolve({ error, status: response.statusCode }));
    });
    request.on('error', (error) => resolve({ error }));
    request.end(body);
  });
}

/**
 * Send an HTTP/1.0 GET of TARGET with no Host header to PORT (HTTP/1.1 makes
 * node's server refuse it first); resolves to the raw answer.
 */
function nameless10(port, target) {
  return new Promise((resolve) => {
    const socket = net.connect(port, '127.0.0.1', () => socket.write(`GET ${target} HTTP/1.0\r\n\r\n`));
    let received = '';
    socket.on('data', (chunk) => { received += chunk; });
    socket.on('close', () => resolve(received));
  });
}

/** Every byte value, a few times over: a body no text handling survives. */
const BINARY = Buffer.concat(Array.from({ length: 4 }, () => Buffer.from(Array.from({ length: 256 }, (_, index) => index))));

test('cacheKey is the sha256 of the method, a space, the host, the path with its query, a newline and the Accept', () => {
  const expected = createHash('sha256').update('GET registry.npmjs.org/is-number?a=1\n').digest('hex');
  assert.equal(cacheKey('GET', 'registry.npmjs.org', '/is-number?a=1'), expected);
  assert.equal(cacheKey('GET', 'registry.npmjs.org', '/is-number?a=1', ''), expected);
  assert.notEqual(cacheKey('GET', 'registry.npmjs.org', '/is-number?a=2'), expected);
  assert.notEqual(cacheKey('HEAD', 'registry.npmjs.org', '/is-number?a=1'), expected);
  const json = createHash('sha256').update('GET registry.npmjs.org/is-number?a=1\napplication/json').digest('hex');
  assert.equal(cacheKey('GET', 'registry.npmjs.org', '/is-number?a=1', 'application/json'), json);
});

test('cacheKey adds a newline and the sha256 of the body for a method with a body, an absent one counting as empty, and never for a GET or a HEAD', () => {
  const sha = (text) => createHash('sha256').update(text).digest('hex');
  const post = (body) => sha(`POST api.osv.dev/v1/querybatch\napplication/json\n${sha(body)}`);
  assert.equal(cacheKey('POST', 'api.osv.dev', '/v1/querybatch', 'application/json', Buffer.from('{"a":1}')), post('{"a":1}'));
  assert.equal(cacheKey('POST', 'api.osv.dev', '/v1/querybatch', 'application/json'), post(''));
  assert.notEqual(
    cacheKey('POST', 'api.osv.dev', '/v1/querybatch', 'application/json', Buffer.from('{"a":2}')),
    post('{"a":1}'),
    'another body is another key',
  );
  assert.equal(
    cacheKey('PUT', 'api.osv.dev', '/x', '', Buffer.from('b')),
    sha(`PUT api.osv.dev/x\n\n${sha('b')}`),
    'any method but GET and HEAD keys its body',
  );
  for (const method of ['GET', 'HEAD']) {
    assert.equal(
      cacheKey(method, 'registry.npmjs.org', '/is-number', '', Buffer.from('ignored')),
      sha(`${method} registry.npmjs.org/is-number\n`),
      `a ${method} key is what it was before bodies were keyed`,
    );
  }
});

test('POSTs to one URL with different bodies are recorded and replayed apart, and a body never recorded is a miss', async () => {
  const dir = cacheDir();
  const target = '/-/npm/v1/security/advisories/bulk';
  const remote = upstream({
    [`POST https://registry.npmjs.org${target}`]: (request) => ({ body: `advice on ${request.body.toString()}` }),
  });
  const recording = await proxy('record', { dir, fetchImpl: remote.fetchImpl });
  const first = await send(recording.port, 'registry.npmjs.org', target, { method: 'POST', body: '{"is-number":["1.0.0"]}' });
  const second = await send(recording.port, 'registry.npmjs.org', target, { method: 'POST', body: '{"left-pad":["1.3.0"]}' });
  await recording.close();
  assert.equal(first.body.toString(), 'advice on {"is-number":["1.0.0"]}');
  assert.equal(second.body.toString(), 'advice on {"left-pad":["1.3.0"]}');
  assert.deepEqual(readdirSync(dir).sort(), [
    cacheKey('POST', 'registry.npmjs.org', target, '', Buffer.from('{"is-number":["1.0.0"]}')),
    cacheKey('POST', 'registry.npmjs.org', target, '', Buffer.from('{"left-pad":["1.3.0"]}')),
  ].sort());
  const replaying = await proxy('replay', { dir });
  const again = await send(replaying.port, 'registry.npmjs.org', target, { method: 'POST', body: '{"left-pad":["1.3.0"]}' });
  const other = await send(replaying.port, 'registry.npmjs.org', target, { method: 'POST', body: '{"is-odd":["3.0.1"]}' });
  await replaying.close();
  assert.equal(again.status, 200);
  assert.equal(again.body.toString(), 'advice on {"left-pad":["1.3.0"]}', 'each body has its own answer');
  assert.equal(other.status, 599, 'a body never recorded is not answered with another body\'s answer');
  assert.deepEqual(replaying.entries.map((entry) => entry.outcome), ['replayed', 'missed']);
});

const BULK = '/-/npm/v1/security/advisories/bulk';
const OSV = ['api.osv.dev'];
const sha = (buffer) => createHash('sha256').update(buffer).digest('hex');

test('readEntry with keep hands back the handle it measured through, so a recording renamed over the entry cannot change the body a replay sends', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'proxy-entry-'));
  const file = path.join(dir, 'entry');
  const entryOf = (body) => `${JSON.stringify({ status: 200, headers: { 'content-length': String(body.length) } })}\n${body}`;
  writeFileSync(file, entryOf('first'));
  const kept = await readEntry(file, { keep: true });
  assert.equal(kept.size, 5);
  // A recording writes a longer entry beside it and renames it into place.
  writeFileSync(`${file}.new`, entryOf('a much longer body'));
  renameSync(`${file}.new`, file);
  const body = await buffer(kept.handle.createReadStream({ start: kept.offset, end: kept.offset + kept.size - 1 }));
  assert.equal(body.toString(), 'first');
  // Without keep, the handle is closed and not handed back.
  const plain = await readEntry(file);
  assert.equal(plain.size, 18);
  assert.equal(plain.handle, undefined);
  rmSync(dir, { recursive: true, force: true });
});

test('canonicalJson sorts every object key, nested ones too, and keeps arrays in their order', () => {
  assert.equal(canonicalJson({ b: 1, a: { d: [3, 1], c: null } }), '{"a":{"c":null,"d":[3,1]},"b":1}');
  assert.equal(canonicalJson([{ y: 1, x: 2 }, 'z']), '[{"x":2,"y":1},"z"]');
  assert.equal(canonicalJson('text'), '"text"');
});

test('canonicalBody keys any other body as it came: empty, not JSON, not gzip after all, or in another encoding', () => {
  for (const [body, encoding] of [
    [Buffer.alloc(0), ''],
    [Buffer.from('not json'), ''],
    [Buffer.from('{"a":1}'), 'gzip'],
    [gzipSync('{"b":1,"a":2}'), 'br'],
  ]) {
    const shaped = canonicalBody('api.osv.dev', '/v1/querybatch', body, encoding);
    assert.equal(shaped.key, body);
    assert.equal(shaped.upstream, body);
    assert.equal(shaped.order, null);
  }
  assert.equal(canonicalBody('api.osv.dev', '/x', Buffer.from('{}')).order, null, 'the encoding defaults to none');
});

test('canonicalBody keys a JSON body with sorted keys and arrays as they came, plain, identity or gzip, and sends it upstream as it came', () => {
  for (const [body, encoding] of [
    [Buffer.from('{"b":[2,1],"a":1}'), ''],
    [Buffer.from('{"b":[2,1],"a":1}'), 'identity'],
    [gzipSync('{"b":[2,1],"a":1}'), 'GZIP'],
  ]) {
    const shaped = canonicalBody('api.expo.dev', '/v2/x', body, encoding);
    assert.equal(shaped.key.toString(), '{"a":1,"b":[2,1]}');
    assert.equal(shaped.upstream, body);
    assert.equal(shaped.order, null);
  }
});

test('canonicalBody sorts the npm bulk advisory body\'s version lists, which are sets, and keeps it as it came for upstream', () => {
  const one = Buffer.from('{"left-pad":["1.3.0","1.2.0"],"is-number":["7.0.0"],"odd":"x"}');
  const two = Buffer.from('{"is-number":["7.0.0"],"odd":"x","left-pad":["1.2.0","1.3.0"]}');
  const first = canonicalBody('registry.npmjs.org', BULK, one);
  assert.equal(first.key.toString(), '{"is-number":["7.0.0"],"left-pad":["1.2.0","1.3.0"],"odd":"x"}');
  assert.deepEqual(canonicalBody('registry.npmjs.org', `${BULK}?x=1`, two).key, first.key, 'the query string does not change the endpoint');
  assert.equal(first.upstream, one);
  assert.equal(first.order, null);
  assert.equal(canonicalBody('registry.npmjs.org', BULK, Buffer.from('[2,1]')).key.toString(), '[2,1]', 'an array body is not the endpoint\'s shape');
  assert.equal(canonicalBody('registry.npmjs.org', BULK, Buffer.from('null')).key.toString(), 'null');
  assert.equal(canonicalBody('registry.npmjs.org', '/-/npm/v1/security/audits', Buffer.from('{"a":[2,1]}')).key.toString(), '{"a":[2,1]}', 'another path keeps its arrays');
});

test('canonicalBody sorts osv querybatch\'s queries for the key and upstream, and says where each stood', () => {
  const osvQuery = (name) => ({ version: '1.0.0', package: { name, ecosystem: 'npm' } });
  const shaped = canonicalBody('api.osv.dev', '/v1/querybatch', Buffer.from(JSON.stringify({ queries: [osvQuery('c'), osvQuery('a'), osvQuery('b'), osvQuery('a')] })));
  assert.deepEqual(shaped.upstream, shaped.key, 'without the snapshot package the key is what goes up');
  assert.deepEqual(JSON.parse(shaped.key).queries.map((query) => query.package.name), ['a', 'a', 'b', 'c']);
  assert.deepEqual(shaped.order, [1, 3, 2, 0]);
  const other = canonicalBody('api.osv.dev', '/v1/querybatch', Buffer.from(JSON.stringify({ queries: [osvQuery('b'), osvQuery('a'), osvQuery('c'), osvQuery('a')] })));
  assert.deepEqual(other.key, shaped.key, 'another order is the same key');
  for (const body of ['{"queries":"x"}', 'null']) {
    const plain = canonicalBody('api.osv.dev', '/v1/querybatch', Buffer.from(body));
    assert.equal(plain.order, null, `${body} has no queries to sort`);
  }
});

// osv-scanner asks about the @blinkbitcoin/app-tooling the consumer's lockfile
// pins to the harness's snapshot commit by that commit alone, as it did in the
// recorded check-security run: `{"commit":"<sha>"}` among ~1,000 package queries.
const SNAPSHOT_A = 'a'.repeat(40);
const SNAPSHOT_B = '0123456789abcdef0123456789abcdef01234567';
const tooling = (sha) => ({ commit: sha });

test('canonicalBody keys osv querybatch\'s query about the snapshot commit without it, and sends that commit upstream', () => {
  const plain = (name, version = '1.0.0') => ({ package: { name, ecosystem: 'npm' }, version });
  const batch = (...queries) => Buffer.from(JSON.stringify({ queries }));
  const one = canonicalBody('api.osv.dev', '/v1/querybatch', batch(tooling(SNAPSHOT_A), plain('z'), plain('a')), '', SNAPSHOT_A);
  const two = canonicalBody('api.osv.dev', '/v1/querybatch', batch(tooling(SNAPSHOT_B), plain('z'), plain('a')), '', SNAPSHOT_B);
  assert.deepEqual(two.key, one.key, 'two snapshots of this repository are one key');
  assert.deepEqual(two.order, one.order, 'and sort the same, so a recorded answer maps back');
  assert.equal(one.key.includes(SNAPSHOT_A), false, 'the key holds no snapshot commit');
  assert.deepEqual(JSON.parse(one.key).queries.find((query) => 'commit' in query), { commit: 'snapshot' });
  assert.deepEqual(JSON.parse(one.upstream).queries[one.order.indexOf(0)], tooling(SNAPSHOT_A), 'upstream asks about the real commit');
  assert.deepEqual(JSON.parse(two.upstream).queries[two.order.indexOf(0)], tooling(SNAPSHOT_B));
  const keyOf = (snapshot, ...queries) => canonicalBody('api.osv.dev', '/v1/querybatch', batch(...queries), '', snapshot).key;
  assert.notDeepEqual(keyOf(SNAPSHOT_A, tooling(SNAPSHOT_B), plain('a')), keyOf(SNAPSHOT_A, tooling('c'.repeat(40)), plain('a')), 'a commit other than the snapshot\'s keeps its commit');
  assert.notDeepEqual(keyOf('', tooling(SNAPSHOT_A), plain('a')), keyOf('', tooling(SNAPSHOT_B), plain('a')), 'with no snapshot named, every commit is keyed as it came');
  assert.notDeepEqual(keyOf(SNAPSHOT_A, tooling(SNAPSHOT_A), plain('z')), keyOf(SNAPSHOT_A, tooling(SNAPSHOT_A), plain('y')), 'another package beside it is another key');
  assert.deepEqual(JSON.parse(keyOf(SNAPSHOT_A, plain('a'), null)).queries, [null, plain('a')], 'a query that is no object is keyed as it came');
});

test('inLiveOrder puts the results back where each query stood, and passes on an answer it cannot', () => {
  const answer = Buffer.from('{"results":[{"r":"a"},{"r":"b"},{"r":"c"}],"x":1}');
  assert.deepEqual(JSON.parse(inLiveOrder(answer, [2, 0, 1])), { results: [{ r: 'b' }, { r: 'c' }, { r: 'a' }], x: 1 });
  for (const body of ['not json', 'null', '{"results":[1]}', '{"error":"x"}']) {
    const passed = Buffer.from(body);
    assert.equal(inLiveOrder(passed, [1, 0]), passed, body);
  }
});

test('an npm bulk audit sent in another order replays the one recording, and the log names the body and the key\'s hashes', async () => {
  const dir = cacheDir();
  const remote = upstream({ [`POST https://registry.npmjs.org${BULK}`]: () => ({ body: '{"left-pad":[]}' }) });
  const one = '{"left-pad":["1.3.0","1.2.0"],"a":["1"]}';
  const two = '{"left-pad":["1.2.0","1.3.0"],"a":["1"]}';
  const recording = await proxy('record', { dir, fetchImpl: remote.fetchImpl });
  await send(recording.port, 'registry.npmjs.org', BULK, { method: 'POST', body: one });
  await recording.close();
  assert.equal(remote.calls[0].body.toString(), one, 'upstream gets the body as it came');
  const replaying = await proxy('replay', { dir });
  const again = await send(replaying.port, 'registry.npmjs.org', BULK, { method: 'POST', body: two });
  await replaying.close();
  assert.equal(again.status, 200);
  assert.equal(again.body.toString(), '{"left-pad":[]}');
  const key = canonicalBody('registry.npmjs.org', BULK, Buffer.from(one)).key;
  assert.equal(recording.entries[0].body, sha(one));
  assert.equal(recording.entries[0].canonical, sha(key));
  assert.equal(replaying.entries[0].body, sha(two));
  assert.equal(replaying.entries[0].canonical, sha(key));
  assert.equal(replaying.entries[0].outcome, 'replayed');
});

test('a body already canonical logs its hash alone, and a GET logs none', async () => {
  const remote = upstream({ 'POST https://registry.npmjs.org/p': { body: 'ok' }, 'https://registry.npmjs.org/g': { body: 'ok' } });
  const recording = await proxy('record', { fetchImpl: remote.fetchImpl });
  await send(recording.port, 'registry.npmjs.org', '/p', { method: 'POST', body: '{"a":1}' });
  await send(recording.port, 'registry.npmjs.org', '/g');
  await recording.close();
  const post = recording.entries.find((entry) => entry.method === 'POST');
  const get = recording.entries.find((entry) => entry.method === 'GET');
  assert.equal(post.body, sha('{"a":1}'));
  assert.equal('canonical' in post, false);
  assert.equal('body' in get, false);
});

test('an osv querybatch goes up sorted and plain, is stored in that order, and is answered, recorded or replayed, in the order each client asked', async () => {
  const dir = cacheDir();
  const osvQuery = (name) => ({ package: { name, ecosystem: 'npm' }, version: '1.0.0' });
  const remote = upstream({
    'POST https://api.osv.dev/v1/querybatch': (request) => ({
      headers: { 'content-type': 'application/json', 'content-length': '999' },
      body: JSON.stringify({ results: JSON.parse(request.body).queries.map((query) => ({ about: query.package.name })) }),
    }),
  });
  const names = (answer) => JSON.parse(answer.body).results.map((result) => result.about);
  const recording = await proxy('record', { dir, fetchImpl: remote.fetchImpl, allow: OSV });
  const recorded = await send(recording.port, 'api.osv.dev', '/v1/querybatch', {
    method: 'POST',
    headers: { 'content-encoding': 'gzip' },
    body: gzipSync(JSON.stringify({ queries: [osvQuery('c'), osvQuery('a'), osvQuery('b')] })),
  });
  await recording.close();
  assert.deepEqual(names(recorded), ['c', 'a', 'b']);
  assert.equal(recorded.headers['content-length'], String(recorded.body.length));
  assert.deepEqual(JSON.parse(remote.calls[0].body).queries.map((query) => query.package.name), ['a', 'b', 'c']);
  assert.equal(remote.calls[0].headers['content-encoding'], undefined, 'the rewritten body goes up plain');
  assert.equal(recording.entries[0].outcome, 'recorded');
  const [file] = readdirSync(dir);
  assert.deepEqual(JSON.parse(readFileSync(path.join(dir, file), 'utf8').split('\n')[1]).results.map((result) => result.about), ['a', 'b', 'c']);
  const replaying = await proxy('replay', { dir, allow: OSV });
  const replayed = await send(replaying.port, 'api.osv.dev', '/v1/querybatch', { method: 'POST', body: JSON.stringify({ queries: [osvQuery('b'), osvQuery('c'), osvQuery('a')] }) });
  const missed = await send(replaying.port, 'api.osv.dev', '/v1/querybatch', { method: 'POST', body: JSON.stringify({ queries: [osvQuery('d')] }) });
  await replaying.close();
  assert.equal(replayed.status, 200);
  assert.deepEqual(names(replayed), ['b', 'c', 'a']);
  assert.equal(replayed.headers['content-length'], String(replayed.body.length));
  assert.equal(missed.status, 599);
  assert.deepEqual(replaying.entries.map((entry) => entry.outcome), ['replayed', 'missed']);
});

test('an osv querybatch recorded at one snapshot of this repository replays at another, its results in the order the client asked', async () => {
  const dir = cacheDir();
  const osvQuery = (name) => ({ package: { name, ecosystem: 'npm' }, version: '1.0.0' });
  const about = (query) => (query.commit === SNAPSHOT_A ? 'tooling' : query.package.name);
  const remote = upstream({
    'POST https://api.osv.dev/v1/querybatch': (request) => ({
      body: JSON.stringify({ results: JSON.parse(request.body).queries.map((query) => ({ about: about(query) })) }),
    }),
  });
  const names = (answer) => JSON.parse(answer.body).results.map((result) => result.about);
  const recording = await proxy('record', { dir, fetchImpl: remote.fetchImpl, allow: OSV, snapshotCommit: SNAPSHOT_A });
  await send(recording.port, 'api.osv.dev', '/v1/querybatch', { method: 'POST', body: JSON.stringify({ queries: [osvQuery('c'), tooling(SNAPSHOT_A), osvQuery('a')] }) });
  await recording.close();
  assert.equal(JSON.parse(remote.calls[0].body).queries.filter((query) => query.commit === SNAPSHOT_A).length, 1, 'upstream got the snapshot commit');
  const replaying = await proxy('replay', { dir, allow: OSV, snapshotCommit: SNAPSHOT_B });
  const replayed = await send(replaying.port, 'api.osv.dev', '/v1/querybatch', { method: 'POST', body: JSON.stringify({ queries: [osvQuery('a'), osvQuery('c'), tooling(SNAPSHOT_B)] }) });
  await replaying.close();
  assert.equal(replayed.status, 200);
  assert.deepEqual(names(replayed), ['a', 'c', 'tooling']);
  assert.deepEqual(replaying.entries.map((entry) => entry.outcome), ['replayed']);
});

test('a replay keeps a missed body in its canonical form and names it in the log line; a miss with no body keeps nothing', async () => {
  const run = mkdtempSync(path.join(scratch, 'missed-run-'));
  const missedDir = path.join(run, 'missed-bodies');
  const replaying = await proxy('replay', { allow: [...ALLOW, ...OSV], missedDir });
  const query = (name) => ({ version: '1.0.0', package: { name, ecosystem: 'npm' } });
  const sent = JSON.stringify({ queries: [query('b'), query('a')] });
  const json = await send(replaying.port, 'api.osv.dev', '/v1/querybatch', { method: 'POST', headers: { 'content-encoding': 'gzip' }, body: gzipSync(sent) });
  const binary = await send(replaying.port, 'registry.npmjs.org', '/p', { method: 'POST', body: BINARY });
  const get = await send(replaying.port, 'registry.npmjs.org', '/g');
  await replaying.close();
  assert.deepEqual([json.status, binary.status, get.status], [599, 599, 599]);
  const key = canonicalBody('api.osv.dev', '/v1/querybatch', Buffer.from(sent)).key;
  const [osv, bin, plain] = replaying.entries;
  assert.equal(osv.missedBody, `missed-bodies/${sha(key)}.json`, 'named by the hash the log calls canonical');
  assert.equal(osv.canonical, sha(key));
  assert.deepEqual(readFileSync(path.join(run, osv.missedBody)), key, 'the body its key was made from, sorted and plain');
  assert.equal(bin.missedBody, `missed-bodies/${sha(BINARY)}.bin`, 'a body that is not JSON is kept as it came');
  assert.deepEqual(readFileSync(path.join(run, bin.missedBody)), BINARY);
  assert.equal('missedBody' in plain, false, 'a GET has no body to keep');
  assert.deepEqual(readdirSync(missedDir).sort(), [`${sha(BINARY)}.bin`, `${sha(key)}.json`].sort());
});

test('a missed body that cannot be written is named in missedBodyError, and the miss is still answered', async () => {
  const blocker = path.join(mkdtempSync(path.join(scratch, 'missed-blocked-')), 'file');
  writeFileSync(blocker, 'not a directory');
  const replaying = await proxy('replay', { allow: OSV, missedDir: path.join(blocker, 'missed-bodies') });
  const missed = await send(replaying.port, 'api.osv.dev', '/v1/querybatch', { method: 'POST', body: '{"queries":[]}' });
  await replaying.close();
  assert.equal(missed.status, 599);
  assert.match(replaying.entries[0].missedBodyError, /missed-bodies\/[0-9a-f]{64}\.json: /);
  assert.equal('missedBody' in replaying.entries[0], false);
});

test('a replay without a directory for missed bodies keeps none', async () => {
  const replaying = await proxy('replay', { allow: OSV });
  await send(replaying.port, 'api.osv.dev', '/v1/querybatch', { method: 'POST', body: '{"queries":[]}' });
  await replaying.close();
  assert.equal('missedBody' in replaying.entries[0], false);
  assert.equal('missedBodyError' in replaying.entries[0], false);
});

test('an osv querybatch answer cut short breaks the client connection and is not stored, and a 5xx is passed through', async () => {
  const dir = cacheDir();
  const broken = () => ({
    body: new Readable({
      read() {
        if (this.started) return;
        this.started = true;
        this.push(Buffer.from('{"res'));
        setImmediate(() => this.destroy(new Error('connection reset')));
      },
    }),
  });
  const body = JSON.stringify({ queries: [{ a: 2 }, { a: 1 }] });
  let recording = await proxy('record', { dir, fetchImpl: upstream({ 'POST https://api.osv.dev/v1/querybatch': broken }).fetchImpl, allow: OSV });
  const cut = await send(recording.port, 'api.osv.dev', '/v1/querybatch', { method: 'POST', body });
  await recording.close();
  assert.ok(cut.error, 'the client saw a whole answer');
  assert.equal(recording.entries[0].outcome, 'upstream-error');
  assert.equal(recording.entries[0].reason, 'connection reset');
  assert.deepEqual(readdirSync(dir), []);
  recording = await proxy('record', { dir, fetchImpl: upstream({ 'POST https://api.osv.dev/v1/querybatch': { status: 503, body: 'busy' } }).fetchImpl, allow: OSV });
  const busy = await send(recording.port, 'api.osv.dev', '/v1/querybatch', { method: 'POST', body });
  await recording.close();
  assert.equal(busy.status, 503);
  assert.equal(busy.body.toString(), 'busy');
  assert.deepEqual(readdirSync(dir), []);
});

test('an osv querybatch answer that cannot be stored breaks the client connection, is logged with the reason, and the proxy goes on answering', async () => {
  const remote = upstream({
    'POST https://api.osv.dev/v1/querybatch': () => ({ body: JSON.stringify({ results: [{ about: 'a' }, { about: 'b' }] }) }),
  });
  // A directory where the entry goes, so the temporary file is written and
  // cannot be renamed into place; a full disk fails the same way. The proxy once exited on it.
  const dir = cacheDir();
  const body = JSON.stringify({ queries: [{ a: 2 }, { a: 1 }] });
  const key = cacheKey('POST', 'api.osv.dev', '/v1/querybatch', '', canonicalBody('api.osv.dev', '/v1/querybatch', Buffer.from(body)).key);
  mkdirSync(path.join(dir, key, 'occupied'), { recursive: true });
  const recording = await proxy('record', { dir, fetchImpl: remote.fetchImpl, allow: OSV });
  const unstored = await send(recording.port, 'api.osv.dev', '/v1/querybatch', { method: 'POST', body });
  const again = await send(recording.port, 'api.osv.dev', '/v1/querybatch', { method: 'POST', body });
  await recording.close();
  for (const answer of [unstored, again]) assert.ok(answer.error, 'the client connection broken');
  assert.deepEqual(recording.entries.map((entry) => [entry.status, entry.outcome]), [[200, 'upstream-error'], [200, 'upstream-error']]);
  assert.match(recording.entries[0].reason, /rename/);
  assert.equal(remote.calls.length, 2, 'nothing stored, so the second request asked upstream again');
  assert.deepEqual(readdirSync(dir), [key], 'no temporary file left behind');
});

test('a request waiting for an osv querybatch recording that could not be stored has its connection broken too', async () => {
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  const remote = upstream({
    'POST https://api.osv.dev/v1/querybatch': async () => { await held; return { body: JSON.stringify({ results: [{ about: 'a' }] }) }; },
  });
  const entries = [];
  const handler = createPackageProxy({
    allow: OSV, mode: 'record', cacheDir: path.join(scratch, 'no-such-osv-cache-2', 'below'), log: (entry) => entries.push(entry), fetchImpl: remote.fetchImpl, retryDelays: [],
  });
  const both = [exchange('api.osv.dev', '/v1/querybatch', { method: 'POST', body: '{"queries":[{"a":1}]}' }), exchange('api.osv.dev', '/v1/querybatch', { method: 'POST', body: '{"queries":[{"a":1}]}' })];
  for (const { req, res } of both) handler(req, res);
  await until(() => remote.calls.length > 0, 'the fetch');
  release();
  const answers = await Promise.all(both.map(({ done }) => done));
  await until(() => entries.length === 2, 'both requests to be logged');
  for (const answer of answers) assert.ok(answer.error, 'the connection broken');
  assert.equal(remote.calls.length, 1, 'the waiter did not ask upstream again');
  assert.deepEqual(entries.map((entry) => entry.outcome), ['upstream-error', 'upstream-error']);
  assert.match(entries[1].reason, /ENOENT/);
  assert.equal(handler.inFlight.size, 0);
});

test('normalAccept lowers the Accept and drops the whitespace around commas and semicolons; none is empty', () => {
  assert.equal(
    normalAccept(' Application/VND.npm.install-v1+json ; q=1.0 ,  application/json ;q=0.8, */*  '),
    'application/vnd.npm.install-v1+json;q=1.0,application/json;q=0.8,*/*',
  );
  assert.equal(normalAccept(undefined), '');
  assert.equal(normalAccept(''), '');
});

test('answers to one URL under different Accept values are recorded and replayed apart, whatever the spelling', async () => {
  const dir = cacheDir();
  const ABBREVIATED = 'application/vnd.npm.install-v1+json; q=1.0, application/json; q=0.8, */*';
  const remote = upstream({
    'https://registry.npmjs.org/x': (request) => ({
      headers: { vary: 'accept' },
      body: request.headers.accept === ABBREVIATED ? 'abbreviated' : `full for ${request.headers.accept}`,
    }),
  });
  const recording = await proxy('record', { dir, fetchImpl: remote.fetchImpl });
  await send(recording.port, 'registry.npmjs.org', '/x', { headers: { accept: ABBREVIATED } });
  await send(recording.port, 'registry.npmjs.org', '/x', { headers: { accept: '*/*' } });
  await recording.close();
  assert.deepEqual(remote.calls.map((call) => call.headers.accept), [ABBREVIATED, '*/*'], 'the client Accept goes upstream as it was');
  assert.deepEqual(readdirSync(dir).sort(), [
    cacheKey('GET', 'registry.npmjs.org', '/x', normalAccept(ABBREVIATED)),
    cacheKey('GET', 'registry.npmjs.org', '/x', '*/*'),
  ].sort());
  const replaying = await proxy('replay', { dir });
  const abbreviated = await send(replaying.port, 'registry.npmjs.org', '/x', { headers: { accept: ABBREVIATED } });
  const respelled = await send(replaying.port, 'registry.npmjs.org', '/x', {
    headers: { accept: 'Application/VND.npm.install-v1+json;q=1.0 ,application/json ; q=0.8,*/*' },
  });
  const any = await send(replaying.port, 'registry.npmjs.org', '/x', { headers: { accept: '*/*' } });
  const none = await send(replaying.port, 'registry.npmjs.org', '/x');
  await replaying.close();
  assert.equal(abbreviated.body.toString(), 'abbreviated');
  assert.equal(respelled.body.toString(), 'abbreviated');
  assert.equal(any.body.toString(), 'full for */*');
  assert.equal(none.status, 599, 'no Accept is an Accept of its own');
});

test('the normal Accept values the metadata fallback names are what pnpm sends, as normalAccept keeps them', () => {
  assert.equal(normalAccept('application/vnd.npm.install-v1+json; q=1.0, application/json; q=0.8, */*'), ABBREVIATED_METADATA);
  assert.deepEqual(FULL_METADATA, [normalAccept('application/json; q=1.0, */*'), normalAccept('application/json')]);
});

test('an abbreviated or */* npm metadata request recorded only in full replays the full document, by GET or HEAD, in FULL_METADATA order', async () => {
  const dir = cacheDir();
  const ABBREVIATED = 'application/vnd.npm.install-v1+json; q=1.0, application/json; q=0.8, */*';
  const remote = upstream({
    'https://registry.npmjs.org/both': (request) => ({ headers: { 'content-type': 'application/json' }, body: `{"full":"${request.headers.accept}"}` }),
    'https://registry.npmjs.org/plain': { headers: { 'content-type': 'application/json' }, body: '{"full":"plain"}' },
    'https://registry.npmjs.org/own': (request) => ({ body: request.headers.accept === ABBREVIATED ? 'abbreviated' : 'full' }),
    'https://nodejs.org/x': { body: 'full elsewhere' },
  });
  const recording = await proxy('record', { dir, fetchImpl: remote.fetchImpl });
  await send(recording.port, 'registry.npmjs.org', '/both', { headers: { accept: 'application/json' } });
  await send(recording.port, 'registry.npmjs.org', '/both', { headers: { accept: 'application/json; q=1.0, */*' } });
  await send(recording.port, 'registry.npmjs.org', '/plain', { headers: { accept: 'application/json' } });
  await send(recording.port, 'registry.npmjs.org', '/own', { headers: { accept: 'application/json' } });
  await send(recording.port, 'registry.npmjs.org', '/own', { headers: { accept: ABBREVIATED } });
  await send(recording.port, 'nodejs.org', '/x', { headers: { accept: 'application/json' } });
  await recording.close();

  const replaying = await proxy('replay', { dir });
  const both = await send(replaying.port, 'registry.npmjs.org', '/both', { headers: { accept: ABBREVIATED } });
  const plain = await send(replaying.port, 'registry.npmjs.org', '/plain', { headers: { accept: ABBREVIATED } });
  const head = await send(replaying.port, 'registry.npmjs.org', '/plain', { method: 'HEAD', headers: { accept: ABBREVIATED } });
  const own = await send(replaying.port, 'registry.npmjs.org', '/own', { headers: { accept: ABBREVIATED } });
  const elsewhere = await send(replaying.port, 'nodejs.org', '/x', { headers: { accept: ABBREVIATED } });
  const fullOfAbbreviated = await send(replaying.port, 'registry.npmjs.org', '/own', { headers: { accept: 'application/json; q=1.0, */*' } });
  const any = await send(replaying.port, 'registry.npmjs.org', '/plain', { method: 'HEAD', headers: { accept: '*/*' } });
  const other = await send(replaying.port, 'registry.npmjs.org', '/plain', { headers: { accept: 'text/html' } });
  await replaying.close();
  assert.equal(any.status, 200, 'a */* HEAD falls back to the full GET too');
  assert.equal(any.headers['content-length'], String('{"full":"plain"}'.length));
  assert.equal(other.status, 599, 'any other Accept does not');
  assert.equal(both.body.toString(), '{"full":"application/json; q=1.0, */*"}', 'the first of FULL_METADATA that is recorded');
  assert.equal(plain.status, 200);
  assert.equal(plain.body.toString(), '{"full":"plain"}');
  assert.equal(plain.headers['content-type'], 'application/json', 'the full document keeps its own Content-Type');
  assert.equal(plain.headers['content-length'], String('{"full":"plain"}'.length));
  assert.equal(head.status, 200);
  assert.equal(head.headers['content-length'], String('{"full":"plain"}'.length), 'a HEAD falls back to the full GET');
  assert.equal(head.body.length, 0);
  assert.equal(own.body.toString(), 'abbreviated', 'an abbreviated entry of its own comes first');
  assert.equal(elsewhere.status, 599, 'only registry.npmjs.org metadata falls back');
  assert.equal(fullOfAbbreviated.status, 599, 'an abbreviated document never answers a full request');
  assert.deepEqual(replaying.entries.map((entry) => entry.outcome), ['replayed', 'replayed', 'replayed', 'replayed', 'missed', 'missed', 'replayed', 'missed']);
});

test('two Accepts of one URL are recorded side by side, each line naming its Accept and key, both stored and served apart; a third is a miss naming its own', async () => {
  const dir = cacheDir();
  const FULL = 'application/json; q=1.0, */*';
  const PLAIN = 'application/json';
  const remote = upstream({ 'https://registry.npmjs.org/x': (request) => ({ headers: { 'content-type': 'application/json' }, body: `{"for":"${request.headers.accept}"}` }) });
  const recording = await proxy('record', { dir, fetchImpl: remote.fetchImpl });
  await send(recording.port, 'registry.npmjs.org', '/x', { headers: { accept: FULL } });
  await send(recording.port, 'registry.npmjs.org', '/x', { headers: { accept: PLAIN } });
  await send(recording.port, 'registry.npmjs.org', '/x', { headers: { accept: FULL } });
  await recording.close();
  const fullKey = cacheKey('GET', 'registry.npmjs.org', '/x', 'application/json;q=1.0,*/*');
  const plainKey = cacheKey('GET', 'registry.npmjs.org', '/x', PLAIN);
  assert.notEqual(fullKey, plainKey);
  // A recorded line is written once its entry is stored, which may come after the next request's line.
  const byOutcomeAndAccept = (lines) => lines.toSorted((left, right) => `${left.outcome} ${left.accept}`.localeCompare(`${right.outcome} ${right.accept}`));
  assert.deepEqual(byOutcomeAndAccept(recording.entries.map(({ outcome, accept, key }) => ({ outcome, accept, key }))), [
    { outcome: 'recorded', accept: PLAIN, key: plainKey },
    { outcome: 'recorded', accept: 'application/json;q=1.0,*/*', key: fullKey },
    { outcome: 'recorded-earlier', accept: 'application/json;q=1.0,*/*', key: fullKey },
  ]);
  assert.deepEqual(readdirSync(dir).sort(), [fullKey, plainKey].sort(), 'both are stored, side by side');
  const storedBody = (key) => readFileSync(path.join(dir, key), 'utf8').split('\n').slice(1).join('\n');
  assert.equal(storedBody(fullKey), `{"for":"${FULL}"}`);
  assert.equal(storedBody(plainKey), `{"for":"${PLAIN}"}`);
  const replaying = await proxy('replay', { dir });
  const full = await send(replaying.port, 'registry.npmjs.org', '/x', { headers: { accept: FULL } });
  const plain = await send(replaying.port, 'registry.npmjs.org', '/x', { headers: { accept: PLAIN } });
  await send(replaying.port, 'registry.npmjs.org', '/x', { headers: { accept: 'text/html' } });
  await replaying.close();
  assert.equal(full.body.toString(), `{"for":"${FULL}"}`, 'each Accept gets its own answer');
  assert.equal(plain.body.toString(), `{"for":"${PLAIN}"}`);
  assert.deepEqual(replaying.entries, [
    { service: 'proxy', host: 'registry.npmjs.org', method: 'GET', path: '/x', status: 200, outcome: 'replayed' },
    { service: 'proxy', host: 'registry.npmjs.org', method: 'GET', path: '/x', status: 200, outcome: 'replayed' },
    {
      service: 'proxy', host: 'registry.npmjs.org', method: 'GET', path: '/x', status: 599, outcome: 'missed',
      accept: 'text/html', key: cacheKey('GET', 'registry.npmjs.org', '/x', 'text/html'),
    },
  ]);
});

test('a recorded answer is stored and logged, and replay answers it byte for byte', async () => {
  const dir = cacheDir();
  const remote = upstream({
    'https://registry.npmjs.org/is-number?write=1': {
      headers: {
        'content-type': 'application/octet-stream',
        'content-length': String(BINARY.length),
        etag: '"abc"',
        date: 'Mon, 01 Dec 2026 00:00:00 GMT',
        'set-cookie': ['a=b'],
        connection: 'keep-alive',
        'transfer-encoding': 'identity',
      },
      body: BINARY,
    },
  });
  const recording = await proxy('record', { dir, fetchImpl: remote.fetchImpl });
  const live = await send(recording.port, 'registry.npmjs.org', '/is-number?write=1');
  await recording.close();
  assert.equal(live.status, 200);
  assert.deepEqual(live.body, BINARY);
  assert.deepEqual(recording.entries, [
    { service: 'proxy', host: 'registry.npmjs.org', method: 'GET', path: '/is-number?write=1', status: 200, outcome: 'recorded', accept: '', key: cacheKey('GET', 'registry.npmjs.org', '/is-number?write=1') },
  ]);
  assert.deepEqual(readdirSync(dir), [cacheKey('GET', 'registry.npmjs.org', '/is-number?write=1')]);

  const replaying = await proxy('replay', { dir });
  const replayed = await send(replaying.port, 'Registry.npmjs.org:443', '/is-number?write=1');
  const other = await send(replaying.port, 'registry.npmjs.org', '/is-number?write=2');
  await replaying.close();
  assert.equal(replayed.status, 200);
  assert.deepEqual(replayed.body, BINARY);
  assert.equal(replayed.headers['content-type'], 'application/octet-stream');
  assert.equal(replayed.headers.etag, '"abc"');
  assert.equal(replayed.headers['content-length'], String(BINARY.length));
  assert.equal(replayed.headers['set-cookie'], undefined);
  assert.notEqual(replayed.headers.date, 'Mon, 01 Dec 2026 00:00:00 GMT');
  assert.equal(other.status, 599, 'another query string is another entry');
  assert.deepEqual(replaying.entries[0], {
    service: 'proxy', host: 'registry.npmjs.org', method: 'GET', path: '/is-number?write=1', status: 200, outcome: 'replayed',
  });
});

test('a gzip body is stored as it came over the wire, its encoding and length with it', async () => {
  const dir = cacheDir();
  const zipped = gzipSync(Buffer.from('{"name":"is-number"}'));
  const remote = upstream({
    'https://registry.npmjs.org/zipped': {
      headers: { 'content-encoding': 'gzip', 'content-length': String(zipped.length) },
      body: zipped,
    },
  });
  const recording = await proxy('record', { dir, fetchImpl: remote.fetchImpl });
  await send(recording.port, 'registry.npmjs.org', '/zipped');
  await recording.close();
  const replaying = await proxy('replay', { dir });
  const replayed = await send(replaying.port, 'registry.npmjs.org', '/zipped');
  await replaying.close();
  assert.deepEqual(replayed.body, zipped);
  assert.equal(replayed.headers['content-encoding'], 'gzip');
  assert.equal(replayed.headers['content-length'], String(zipped.length));
});

test('a HEAD answer is recorded and replayed with its headers and no body', async () => {
  const dir = cacheDir();
  const remote = upstream({ 'HEAD https://nodejs.org/dist/index.json': { headers: { 'content-length': '1234', etag: '"h"' }, body: '' } });
  const recording = await proxy('record', { dir, fetchImpl: remote.fetchImpl });
  const live = await send(recording.port, 'nodejs.org', '/dist/index.json', { method: 'HEAD' });
  await recording.close();
  assert.equal(live.status, 200);
  const replaying = await proxy('replay', { dir });
  const replayed = await send(replaying.port, 'nodejs.org', '/dist/index.json', { method: 'HEAD' });
  const get = await send(replaying.port, 'nodejs.org', '/dist/index.json');
  await replaying.close();
  assert.equal(replayed.status, 200);
  assert.equal(replayed.headers['content-length'], '1234');
  assert.equal(replayed.headers.etag, '"h"');
  assert.equal(replayed.body.length, 0);
  assert.equal(get.status, 599, 'a HEAD answer is not a GET answer');
});

test('a replayed HEAD with no entry of its own is answered from the recorded GET, headers only; without either it is a miss', async () => {
  const dir = cacheDir();
  const remote = upstream({ 'https://registry.npmjs.org/left-pad': { headers: { etag: '"g"' }, body: 'the document' } });
  const recording = await proxy('record', { dir, fetchImpl: remote.fetchImpl });
  await send(recording.port, 'registry.npmjs.org', '/left-pad');
  await recording.close();
  const replaying = await proxy('replay', { dir });
  const head = await send(replaying.port, 'registry.npmjs.org', '/left-pad', { method: 'HEAD' });
  const other = await send(replaying.port, 'registry.npmjs.org', '/right-pad', { method: 'HEAD' });
  await replaying.close();
  assert.equal(head.status, 200);
  assert.equal(head.headers.etag, '"g"');
  assert.equal(head.headers['content-length'], String('the document'.length), 'the GET body\'s length');
  assert.equal(head.body.length, 0);
  assert.equal(other.status, 599);
  assert.deepEqual(replaying.entries.map((entry) => entry.outcome), ['replayed', 'missed']);
});

test('a replayed entry, the GET a HEAD falls back to included, has its modification time stamped with now, which prune-caches.sh reads as its last use', async () => {
  const dir = cacheDir();
  const recording = await proxy('record', { dir });
  await send(recording.port, 'repo1.maven.org', '/maven2/x/y/1/y-1.pom');
  await recording.close();
  const file = path.join(dir, cacheKey('GET', 'repo1.maven.org', '/maven2/x/y/1/y-1.pom'));
  const old = new Date('2026-01-01T00:00:00Z');
  utimesSync(file, old, old);
  const before = Date.now() - 1000;
  const replaying = await proxy('replay', { dir });
  const got = await send(replaying.port, 'repo1.maven.org', '/maven2/x/y/1/y-1.pom');
  assert.equal(got.status, 404);
  assert.ok(statSync(file).mtimeMs >= before, `the GET was not stamped: ${statSync(file).mtime.toISOString()}`);
  utimesSync(file, old, old);
  const head = await send(replaying.port, 'repo1.maven.org', '/maven2/x/y/1/y-1.pom', { method: 'HEAD' });
  await replaying.close();
  assert.equal(head.status, 404);
  assert.ok(statSync(file).mtimeMs >= before, 'the GET a HEAD was answered from was not stamped');
});

test('a 404 is an answer like any other: recorded, then replayed', async () => {
  const dir = cacheDir();
  const recording = await proxy('record', { dir });
  const live = await send(recording.port, 'repo1.maven.org', '/maven2/x/y/1/y-1.pom');
  await recording.close();
  assert.equal(live.status, 404);
  assert.equal(recording.entries[0].outcome, 'recorded');
  assert.equal(recording.entries[0].status, 404);
  const replaying = await proxy('replay', { dir });
  const replayed = await send(replaying.port, 'repo1.maven.org', '/maven2/x/y/1/y-1.pom');
  await replaying.close();
  assert.equal(replayed.status, 404);
  assert.equal(replayed.body.toString(), 'not found');
});

test('recording again refreshes an entry', async () => {
  const dir = cacheDir();
  let version = 1;
  const remote = upstream({ 'https://registry.npmjs.org/moving': () => ({ body: `version ${version}` }) });
  const first = await proxy('record', { dir, fetchImpl: remote.fetchImpl });
  await send(first.port, 'registry.npmjs.org', '/moving');
  await first.close();
  version = 2;
  const recording = await proxy('record', { dir, fetchImpl: remote.fetchImpl });
  await send(recording.port, 'registry.npmjs.org', '/moving');
  await recording.close();
  assert.equal(remote.calls.length, 2, 'a new recording asks upstream again');
  const replaying = await proxy('replay', { dir });
  const replayed = await send(replaying.port, 'registry.npmjs.org', '/moving');
  await replaying.close();
  assert.equal(replayed.body.toString(), 'version 2');
  assert.equal(readdirSync(dir).length, 1);
});

/** Record every URL of ROUTES (URL to answer) into a fresh cache through a record-mode proxy for ALLOW; resolves to the cache directory. */
async function recorded(routes, allow = ALLOW) {
  const dir = cacheDir();
  const recording = await proxy('record', { dir, fetchImpl: upstream(routes).fetchImpl, allow });
  for (const url of Object.keys(routes)) {
    const { hostname, pathname } = new URL(url);
    await send(recording.port, hostname, pathname);
  }
  await recording.close();
  return dir;
}

test('changesUpstream is a listing asked by GET or HEAD: a package document or index, a release listing, an API answer or TUF metadata; never a versioned artifact or a POST', () => {
  const changing = [
    ['registry.npmjs.org', '/is-number'],
    ['registry.npmjs.org', '/@scope%2fname'],
    ['index.rubygems.org', '/info/fastlane'],
    ['index.rubygems.org', '/versions'],
    ['rubygems.org', '/specs.4.8.gz'],
    ['rubygems.org', '/api/v1/dependencies?gems=fastlane'],
    ['pypi.org', '/simple/semgrep/'],
    ['pypi.org', '/pypi/semgrep/json'],
    ['repo.maven.apache.org', '/maven2/com/facebook/react/react-android/maven-metadata.xml'],
    ['repo1.maven.org', '/maven2/org/x/y/maven-metadata.xml.sha1'],
    ['maven.google.com', '/master-index.xml'],
    ['maven.google.com', '/androidx/core/group-index.xml'],
    ['dl.google.com', '/dl/android/maven2/com/android/tools/build/gradle/maven-metadata.xml'],
    ['dl.google.com', '/android/repository/repository2-3.xml'],
    ['plugins.gradle.org', '/m2/org/x/y/maven-metadata.xml'],
    ['plugins-artifacts.gradle.org', '/org/x/y/maven-metadata.xml'],
    ['repo.reactnative.dev', '/com/facebook/react/react-android/maven-metadata.xml'],
    ['services.gradle.org', '/versions/current'],
    ['nodejs.org', '/dist/index.json'],
    ['nodejs.org', '/dist/latest-v24.x/SHASUMS256.txt'],
    ['mise.jdx.dev', '/releases.tsv'],
    ['mise-versions.jdx.dev', '/data/node'],
    ['mise-java.jdx.dev', '/jvm/ga/linux/aarch64.json'],
    ['storage.googleapis.com', '/chrome-for-testing-public/LATEST_RELEASE_STABLE'],
    ['tuf-repo-cdn.sigstore.dev', '/timestamp.json'],
    ['tuf-repo.github.com', '/timestamp.json'],
    ['tuf-repo.github.com', '/targets/trusted_root.json'],
    ['semgrep.dev', '/c/p/secrets'],
    ['reactnative.directory', '/api/libraries/check?packages=expo'],
    ['api.expo.dev', '/v2/versions/latest'],
    ['exp.host', '/--/api/v2/project/configuration/schema/58.0.0'],
    ['api.osv.dev', '/v1/vulns/GHSA-3g3m-2fjr-6pw4'],
  ];
  for (const [host, target] of changing) {
    assert.equal(changesUpstream('GET', host, target), true, `${host}${target}`);
    assert.equal(changesUpstream('HEAD', host, target), true, `HEAD ${host}${target}`);
  }
  const unchanging = [
    ['registry.npmjs.org', '/is-number/-/is-number-7.0.0.tgz'],
    ['index.rubygems.org', '/gems/fastlane-2.228.0.gem'],
    ['rubygems.org', '/gems/fastlane-2.228.0.gem'],
    ['rubygems.org', '/quick/Marshal.4.8/fastlane-2.228.0.gemspec.rz'],
    ['repo.maven.apache.org', '/maven2/com/facebook/react/react-android/0.80.0/react-android-0.80.0.aar'],
    ['repo1.maven.org', '/maven2/org/x/y/1.0/y-1.0.pom?maven-metadata.xml'],
    ['dl.google.com', '/dl/android/maven2/com/android/tools/build/gradle/8.0.0/gradle-8.0.0.jar'],
    ['dl.google.com', '/android/repository/platform-tools-latest-linux.zip'],
    ['services.gradle.org', '/distributions/gradle-8.14-bin.zip'],
    ['nodejs.org', '/dist/v24.23.0/node-v24.23.0-linux-arm64.tar.gz'],
    ['nodejs.org', '/download/release/v24.23.0/SHASUMS256.txt'],
    ['mise.jdx.dev', '/v2026.1.0/mise-v2026.1.0-linux-x64'],
    ['storage.googleapis.com', '/chrome-for-testing-public/158.0.8127.88/linux-arm64/chrome-linux-arm64.zip'],
    ['github.com', '/jdx/mise/releases/download/v2026.1.0/mise-v2026.1.0-linux-x64'],
    ['files.pythonhosted.org', '/packages/99/91/semgrep.whl'],
    ['downloads.gradle.org', '/distributions/gradle-8.14-bin.zip'],
    ['evil.example', '/anything'],
  ];
  for (const [host, target] of unchanging) assert.equal(changesUpstream('GET', host, target), false, `${host}${target}`);
  // A request with a body is keyed on it: one that moved asks with another body, a miss.
  assert.equal(changesUpstream('POST', 'registry.npmjs.org', '/-/npm/v1/security/advisories/bulk'), false);
  assert.equal(changesUpstream('POST', 'registry.npmjs.org', '/is-number'), false);
  assert.equal(changesUpstream('POST', 'api.osv.dev', '/v1/querybatch'), false);
});

test('every host on the run\'s allow list is either a host of listings or one that serves only what never changes, never both', () => {
  const runScript = readFileSync(path.join(ROOT, 'scripts/integration/run.sh'), 'utf8');
  const list = /^package_hosts=\(([^)]*)\)/m.exec(runScript);
  assert.ok(list, 'run.sh declares package_hosts');
  // github.com is on the allow list beside them (`allow=(--allow github.com)`).
  const hosts = ['github.com', ...list[1].split(/\s+/).filter(Boolean)];
  assert.ok(hosts.length > 20, `read ${hosts.length} hosts`);
  for (const host of hosts) {
    assert.ok(LISTINGS.has(host) !== UNCHANGING_HOSTS.has(host), `${host}: in LISTINGS or UNCHANGING_HOSTS, and in one of them alone`);
  }
  for (const host of [...LISTINGS.keys(), ...UNCHANGING_HOSTS]) assert.ok(hosts.includes(host), `${host} is on the allow list`);
});

test('record-missing asks for a recorded listing again: Bundler\'s compact index, PyPI\'s simple index, mise\'s release listings, and records what changed', async () => {
  const allow = ['index.rubygems.org', 'pypi.org', 'mise-versions.jdx.dev', 'rubygems.org', 'nodejs.org'];
  const listings = ['https://index.rubygems.org/info/fastlane', 'https://pypi.org/simple/semgrep/', 'https://mise-versions.jdx.dev/data/node', 'https://nodejs.org/dist/index.json'];
  const gem = 'https://rubygems.org/gems/fastlane-2.228.0.gem';
  const dir = await recorded(Object.fromEntries([...listings, gem].map((url) => [url, { headers: { etag: '"old"' }, body: 'old' }])), allow);
  const remote = upstream(Object.fromEntries([...listings, gem].map((url) => [url, { headers: { etag: '"new"' }, body: 'new' }])));
  const filling = await proxy('record-missing', { dir, fetchImpl: remote.fetchImpl, allow });
  const answers = [];
  for (const url of [...listings, gem]) {
    const { hostname, pathname } = new URL(url);
    answers.push((await send(filling.port, hostname, pathname)).body.toString());
  }
  await filling.close();
  assert.deepEqual(answers, ['new', 'new', 'new', 'new', 'old'], 'every listing as upstream has it now, the gem of one version as recorded');
  assert.deepEqual(remote.calls.map((call) => call.url), listings, 'upstream asked for the listings alone');
  for (const call of remote.calls) assert.equal(call.headers['if-none-match'], '"old"', `${call.url} asked with the stored ETag`);
  // A recording logs once stored, after its client has the body: the lines come in no fixed order.
  assert.deepEqual(
    filling.entries.map((entry) => `${entry.host}${entry.path} ${entry.outcome}`).sort(),
    [...listings.map((url) => `${url.slice('https://'.length)} recorded`), 'rubygems.org/gems/fastlane-2.228.0.gem replayed'].sort(),
  );
});

test('record-missing answers what the recording holds from it without asking upstream, and records what it lacks', async () => {
  const tarball = 'https://registry.npmjs.org/is-number/-/is-number-7.0.0.tgz';
  const release = 'https://nodejs.org/dist/v24.23.0/SHASUMS256.txt';
  const dir = await recorded({ [tarball]: { body: BINARY }, [release]: { body: 'sums' } });
  const remote = upstream({
    [tarball]: { body: 'not this' },
    [release]: { body: 'nor this' },
    'https://registry.npmjs.org/is-odd/-/is-odd-3.0.1.tgz': { body: 'new' },
  });
  const filling = await proxy('record-missing', { dir, fetchImpl: remote.fetchImpl });
  const held = await send(filling.port, 'registry.npmjs.org', '/is-number/-/is-number-7.0.0.tgz');
  const sums = await send(filling.port, 'nodejs.org', '/dist/v24.23.0/SHASUMS256.txt');
  const lacked = await send(filling.port, 'registry.npmjs.org', '/is-odd/-/is-odd-3.0.1.tgz');
  await filling.close();
  assert.deepEqual(held.body, BINARY);
  assert.equal(sums.body.toString(), 'sums');
  assert.equal(lacked.body.toString(), 'new');
  assert.deepEqual(remote.calls.map((call) => call.url), ['https://registry.npmjs.org/is-odd/-/is-odd-3.0.1.tgz'], 'upstream asked for what was missing alone');
  assert.deepEqual(filling.entries.map((entry) => entry.outcome), ['replayed', 'replayed', 'recorded']);
  const replaying = await proxy('replay', { dir });
  const later = await send(replaying.port, 'registry.npmjs.org', '/is-odd/-/is-odd-3.0.1.tgz');
  await replaying.close();
  assert.equal(later.body.toString(), 'new', 'what it recorded is in the recording');
});

test('record-missing asks for a recorded package document again with its ETag and Last-Modified, and answers a 304 from the recording', async () => {
  const modified = 'Mon, 07 Dec 2026 10:00:00 GMT';
  const dir = await recorded({ 'https://registry.npmjs.org/is-number': { headers: { etag: '"v1"', 'last-modified': modified, 'content-type': 'application/json' }, body: '{"v":1}' } });
  const remote = upstream({ 'https://registry.npmjs.org/is-number': { status: 304, headers: { etag: '"v1"' }, body: '' } });
  const filling = await proxy('record-missing', { dir, fetchImpl: remote.fetchImpl });
  // The client's own validator is never what goes up: the stored answer's is.
  const answer = await send(filling.port, 'registry.npmjs.org', '/is-number', { headers: { 'if-none-match': '"the client\'s"' } });
  const again = await send(filling.port, 'registry.npmjs.org', '/is-number');
  await filling.close();
  assert.equal(answer.status, 200);
  assert.equal(answer.body.toString(), '{"v":1}');
  assert.equal(answer.headers.etag, '"v1"');
  assert.equal(again.body.toString(), '{"v":1}');
  assert.equal(remote.calls.length, 1, 'asked once per recording');
  assert.equal(remote.calls[0].headers['if-none-match'], '"v1"');
  assert.equal(remote.calls[0].headers['if-modified-since'], modified);
  assert.deepEqual(
    filling.entries.map(({ outcome, status, key }) => ({ outcome, status, key })),
    [
      { outcome: 'revalidated', status: 200, key: cacheKey('GET', 'registry.npmjs.org', '/is-number') },
      { outcome: 'recorded-earlier', status: 200, key: cacheKey('GET', 'registry.npmjs.org', '/is-number') },
    ],
  );
  assert.equal(readdirSync(dir).length, 1, 'no 304 is stored');
});

test('record-missing asks with the Last-Modified alone when the recorded answer has no ETag', async () => {
  const modified = 'Mon, 07 Dec 2026 10:00:00 GMT';
  const dir = await recorded({ 'https://tuf-repo-cdn.sigstore.dev/timestamp.json': { headers: { 'last-modified': modified }, body: '{"signed":{}}' } }, ['tuf-repo-cdn.sigstore.dev']);
  const remote = upstream({ 'https://tuf-repo-cdn.sigstore.dev/timestamp.json': { status: 304, body: '' } });
  const filling = await proxy('record-missing', { dir, fetchImpl: remote.fetchImpl, allow: ['tuf-repo-cdn.sigstore.dev'] });
  const answer = await send(filling.port, 'tuf-repo-cdn.sigstore.dev', '/timestamp.json');
  await filling.close();
  assert.equal(answer.body.toString(), '{"signed":{}}');
  assert.equal(remote.calls[0].headers['if-modified-since'], modified);
  assert.equal(remote.calls[0].headers['if-none-match'], undefined);
  assert.deepEqual(filling.entries.map((entry) => entry.outcome), ['revalidated']);
});

test('record-missing records a package document that changed upstream over the recorded one', async () => {
  const dir = await recorded({ 'https://registry.npmjs.org/is-number': { headers: { etag: '"v1"' }, body: '{"v":1}' } });
  const remote = upstream({ 'https://registry.npmjs.org/is-number': { headers: { etag: '"v2"' }, body: '{"v":2}' } });
  const filling = await proxy('record-missing', { dir, fetchImpl: remote.fetchImpl });
  const answer = await send(filling.port, 'registry.npmjs.org', '/is-number');
  await filling.close();
  assert.equal(answer.body.toString(), '{"v":2}');
  assert.equal(remote.calls[0].headers['if-none-match'], '"v1"');
  assert.deepEqual(filling.entries.map((entry) => entry.outcome), ['recorded']);
  const replaying = await proxy('replay', { dir });
  const later = await send(replaying.port, 'registry.npmjs.org', '/is-number');
  await replaying.close();
  assert.equal(later.body.toString(), '{"v":2}');
});

test('record-missing asks for a recorded document whole when it has no ETag or Last-Modified, or is not a 200', async () => {
  const dir = await recorded({
    'https://registry.npmjs.org/plain': { body: 'old' },
    'https://registry.npmjs.org/gone': { status: 404, headers: { etag: '"404"' }, body: 'not found' },
  });
  const remote = upstream({ 'https://registry.npmjs.org/plain': { body: 'new' }, 'https://registry.npmjs.org/gone': { body: 'back' } });
  const filling = await proxy('record-missing', { dir, fetchImpl: remote.fetchImpl });
  const plain = await send(filling.port, 'registry.npmjs.org', '/plain');
  const gone = await send(filling.port, 'registry.npmjs.org', '/gone');
  await filling.close();
  assert.deepEqual([plain.body.toString(), gone.body.toString()], ['new', 'back']);
  for (const call of remote.calls) {
    assert.equal(call.headers['if-none-match'], undefined, call.url);
    assert.equal(call.headers['if-modified-since'], undefined, call.url);
  }
});

test('record-missing asks again whole when the recorded entry is gone by the time upstream answers 304', async () => {
  const dir = await recorded({ 'https://registry.npmjs.org/is-number': { headers: { etag: '"v1"' }, body: '{"v":1}' } });
  const file = path.join(dir, cacheKey('GET', 'registry.npmjs.org', '/is-number'));
  const remote = upstream({
    'https://registry.npmjs.org/is-number': (request) => {
      if (!request.headers['if-none-match']) return { headers: { etag: '"v1"' }, body: '{"v":"whole"}' };
      rmSync(file);
      return { status: 304, body: '' };
    },
  });
  const filling = await proxy('record-missing', { dir, fetchImpl: remote.fetchImpl });
  const answer = await send(filling.port, 'registry.npmjs.org', '/is-number');
  await filling.close();
  assert.equal(answer.body.toString(), '{"v":"whole"}');
  assert.equal(remote.calls.length, 2);
  assert.deepEqual(filling.entries.map((entry) => entry.outcome), ['recorded']);
});

test('with a checked directory, an entry one proxy of the run recorded is answered from the store by another, upstream asked once', async () => {
  const dir = cacheDir();
  const checkedDir = path.join(scratch, `checked-${caches}`, 'run-1');
  const remote = upstream({ 'https://registry.npmjs.org/expo': { headers: { 'content-type': 'application/json' }, body: '{"name":"expo"}' } });
  const first = await proxy('record', { dir, fetchImpl: remote.fetchImpl, checkedDir });
  await send(first.port, 'registry.npmjs.org', '/expo');
  await first.close();
  const second = await proxy('record', { dir, fetchImpl: remote.fetchImpl, checkedDir });
  const answer = await send(second.port, 'registry.npmjs.org', '/expo');
  await second.close();
  assert.equal(answer.body.toString(), '{"name":"expo"}');
  assert.equal(answer.headers['content-type'], 'application/json');
  assert.equal(remote.calls.length, 1, 'the second proxy of the run never asked upstream');
  assert.deepEqual(second.entries.map((entry) => entry.outcome), ['recorded-earlier']);
  assert.ok(existsSync(path.join(checkedDir, cacheKey('GET', 'registry.npmjs.org', '/expo'))), 'the mark is named for the key');
  const otherRun = await proxy('record', { dir, fetchImpl: remote.fetchImpl, checkedDir: path.join(path.dirname(checkedDir), 'run-2') });
  await send(otherRun.port, 'registry.npmjs.org', '/expo');
  await otherRun.close();
  assert.equal(remote.calls.length, 2, 'another run asks again');
});

test('with a checked directory, a package document one proxy of the run revalidated is not asked again by another', async () => {
  const dir = await recorded({ 'https://registry.npmjs.org/is-number': { headers: { etag: '"v1"' }, body: '{"v":1}' } });
  const checkedDir = path.join(scratch, `checked-${caches}`, 'run-1');
  const remote = upstream({ 'https://registry.npmjs.org/is-number': { status: 304, body: '' } });
  const outcomes = [];
  for (let cell = 0; cell < 3; cell += 1) {
    const filling = await proxy('record-missing', { dir, fetchImpl: remote.fetchImpl, checkedDir });
    const answer = await send(filling.port, 'registry.npmjs.org', '/is-number');
    await filling.close();
    assert.equal(answer.body.toString(), '{"v":1}');
    outcomes.push(...filling.entries.map((entry) => entry.outcome));
  }
  assert.equal(remote.calls.length, 1);
  assert.deepEqual(outcomes, ['revalidated', 'recorded-earlier', 'recorded-earlier']);
});

test('a mark whose entry is gone is asked upstream again, and one that cannot be written still answers', async () => {
  const dir = cacheDir();
  const root = path.join(scratch, `checked-${caches}`);
  const checkedDir = path.join(root, 'run-1');
  const remote = upstream({ 'https://registry.npmjs.org/expo': { body: 'expo' } });
  mkdirSync(checkedDir, { recursive: true });
  writeFileSync(path.join(checkedDir, cacheKey('GET', 'registry.npmjs.org', '/expo')), '');
  const lost = await proxy('record', { dir, fetchImpl: remote.fetchImpl, checkedDir });
  const answer = await send(lost.port, 'registry.npmjs.org', '/expo');
  await lost.close();
  assert.equal(answer.body.toString(), 'expo');
  assert.deepEqual(lost.entries.map((entry) => entry.outcome), ['recorded']);
  // A file where the run's directory would be: the mark cannot be made.
  writeFileSync(path.join(root, 'run-2'), '');
  const unmarked = await proxy('record', { dir: cacheDir(), fetchImpl: remote.fetchImpl, checkedDir: path.join(root, 'run-2') });
  const kept = await send(unmarked.port, 'registry.npmjs.org', '/expo');
  await unmarked.close();
  assert.equal(kept.body.toString(), 'expo');
  assert.deepEqual(unmarked.entries.map((entry) => entry.outcome), ['recorded']);
});

test('one recording asks upstream once per entry: a request while it records waits for it, a later one is answered from it', async () => {
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  const remote = upstream({
    'https://registry.npmjs.org/expo': async () => {
      await held;
      return { headers: { 'content-type': 'application/json' }, body: '{"name":"expo"}' };
    },
  });
  const recording = await proxy('record', { fetchImpl: remote.fetchImpl });
  const asked = [send(recording.port, 'registry.npmjs.org', '/expo'), send(recording.port, 'registry.npmjs.org', '/expo')];
  await until(() => remote.calls.length === 1, 'the first request to reach upstream');
  release();
  const answers = await Promise.all(asked);
  const later = await send(recording.port, 'registry.npmjs.org', '/expo');
  await recording.close();
  assert.equal(remote.calls.length, 1, 'upstream asked once');
  for (const answer of [...answers, later]) {
    assert.equal(answer.status, 200);
    assert.equal(answer.body.toString(), '{"name":"expo"}');
    assert.equal(answer.headers['content-type'], 'application/json');
  }
  assert.deepEqual(recording.entries.map((entry) => entry.outcome).sort(), ['recorded', 'recorded-earlier', 'recorded-earlier']);
});

/**
 * A request for HANDLER called directly, with no server between: REQ a
 * request for TARGET as HOST asks it, by METHOD (a GET by default) with BODY
 * when given, RES a stream standing in for
 * the response, and DONE resolving to `{ status, body }`, or `{ error,
 * status }` once RES is destroyed. Two of them handed over in one tick reach
 * the proxy in the same turn of the event loop, which no pair of sockets can
 * promise.
 */
function exchange(host, target, { method = 'GET', body } = {}) {
  const req = Object.assign(Readable.from(body ? [Buffer.from(body)] : []), { method, url: target, headers: { host } });
  const res = new PassThrough();
  res.writeHead = (status) => {
    res.status = status;
    return res;
  };
  const done = buffer(res).then((body) => ({ status: res.status, body }), (error) => ({ error, status: res.status }));
  return { req, res, done };
}

/** A proxy handler in record mode over FETCHIMPL, logging into `entries`. */
function recordingHandler(fetchImpl) {
  const entries = [];
  const handler = createPackageProxy({ allow: ALLOW, mode: 'record', cacheDir: cacheDir(), log: (entry) => entries.push(entry), fetchImpl, retryDelays: [] });
  return { handler, entries };
}

test('two requests for one entry in the same tick make one upstream fetch, both get the body, and none is left in flight', async () => {
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  const remote = upstream({ 'https://registry.npmjs.org/rpds': async () => { await held; return { body: 'rpds' }; } });
  const { handler, entries } = recordingHandler(remote.fetchImpl);
  const both = [exchange('registry.npmjs.org', '/rpds'), exchange('registry.npmjs.org', '/rpds')];
  for (const { req, res } of both) handler(req, res);
  await until(() => remote.calls.length > 0, 'the first fetch');
  release();
  const answers = await Promise.all(both.map(({ done }) => done));
  await until(() => entries.length === 2, 'both requests to be logged');
  assert.equal(remote.calls.length, 1, 'upstream asked once');
  for (const answer of answers) {
    assert.equal(answer.status, 200);
    assert.equal(answer.body.toString(), 'rpds');
  }
  assert.deepEqual(entries.map((entry) => entry.outcome), ['recorded', 'recorded-earlier']);
  assert.equal(handler.inFlight.size, 0);
});

test('a fetch that fails fails the request waiting for it the same way, without asking upstream again', async () => {
  const cases = [
    { what: 'an upstream 5xx', route: () => ({ status: 503, body: 'busy' }), status: 503, outcome: 'upstream-error', body: 'upstream error: https://registry.npmjs.org/x answered 503' },
    {
      what: 'an upstream that cannot be reached',
      route: () => { throw Object.assign(new Error('getaddrinfo ENOTFOUND'), { code: 'ENOTFOUND' }); },
      status: 502,
      outcome: 'upstream-error',
      body: 'upstream error: https://registry.npmjs.org/x: getaddrinfo ENOTFOUND',
    },
    { what: 'a redirect off the allow list', route: () => ({ status: 302, headers: { location: 'https://evil.example/x' } }), status: 403, outcome: 'denied', body: 'not allowed: evil.example/x (a redirect from https://registry.npmjs.org/x)' },
  ];
  for (const { what, route, status, outcome, body } of cases) {
    let release;
    const held = new Promise((resolve) => { release = resolve; });
    const remote = upstream({ 'https://registry.npmjs.org/x': async () => { await held; return route(); } });
    const { handler, entries } = recordingHandler(remote.fetchImpl);
    const both = [exchange('registry.npmjs.org', '/x'), exchange('registry.npmjs.org', '/x')];
    for (const { req, res } of both) handler(req, res);
    await until(() => remote.calls.length > 0, `the fetch of ${what}`);
    release();
    const [, waiter] = await Promise.all(both.map(({ done }) => done));
    await until(() => entries.length === 2, `both requests for ${what} to be logged`);
    assert.equal(remote.calls.length, 1, `${what}: upstream asked once`);
    assert.equal(waiter.status, status, what);
    assert.equal(waiter.body.toString(), body, what);
    assert.deepEqual(entries.map((entry) => [entry.status, entry.outcome]), [[status, outcome], [status, outcome]], what);
    assert.equal(entries[1].path, '/x', what);
    assert.equal(handler.inFlight.size, 0, what);
  }
});

test('an answer cut short breaks the connection of the request waiting for it too', async () => {
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  const broken = () => new Readable({ read() { this.push('part'); this.destroy(new Error('socket hang up')); } });
  const remote = upstream({ 'https://registry.npmjs.org/cut': async () => { await held; return { body: broken() }; } });
  const { handler, entries } = recordingHandler(remote.fetchImpl);
  const both = [exchange('registry.npmjs.org', '/cut'), exchange('registry.npmjs.org', '/cut')];
  for (const { req, res } of both) handler(req, res);
  await until(() => remote.calls.length > 0, 'the fetch');
  release();
  const answers = await Promise.all(both.map(({ done }) => done));
  await until(() => entries.length === 2, 'both requests to be logged');
  assert.equal(remote.calls.length, 1);
  for (const answer of answers) assert.ok(answer.error, 'the connection broken');
  assert.deepEqual(entries.map((entry) => [entry.outcome, entry.reason]), [['upstream-error', 'socket hang up'], ['upstream-error', 'socket hang up']]);
  assert.equal(handler.inFlight.size, 0);
});

test('a waiting request whose client goes away first, or a recording one whose client does, leaves nothing in flight', async () => {
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  const remote = upstream({ 'https://registry.npmjs.org/gone': async () => { await held; return { body: 'gone' }; } });
  const { handler, entries } = recordingHandler(remote.fetchImpl);
  const [recorder, waiter, other] = [1, 2, 3].map(() => exchange('registry.npmjs.org', '/gone'));
  for (const { req, res } of [recorder, waiter]) handler(req, res);
  await until(() => remote.calls.length > 0, 'the fetch');
  waiter.res.destroy();
  assert.ok((await waiter.done).error, 'the waiter is gone');
  assert.equal(handler.inFlight.size, 1, 'the recording still in flight');
  release();
  assert.equal((await recorder.done).body.toString(), 'gone');
  await until(() => entries.length === 2, 'both requests to be logged');
  assert.equal(handler.inFlight.size, 0);

  // The recorder's own client gone: the entry is still stored and released.
  let releaseSecond;
  const heldSecond = new Promise((resolve) => { releaseSecond = resolve; });
  const second = upstream({ 'https://registry.npmjs.org/left': async () => { await heldSecond; return { body: 'left' }; } });
  const proxied = recordingHandler(second.fetchImpl);
  const [leaving, staying] = [1, 2].map(() => exchange('registry.npmjs.org', '/left'));
  for (const { req, res } of [leaving, staying]) proxied.handler(req, res);
  await until(() => second.calls.length > 0, 'the second fetch');
  leaving.res.destroy();
  releaseSecond();
  assert.equal((await staying.done).body.toString(), 'left');
  await until(() => proxied.entries.length === 2, 'both requests to be logged');
  assert.equal(second.calls.length, 1);
  assert.deepEqual(proxied.entries.map((entry) => entry.outcome), ['recorded', 'recorded-earlier']);
  assert.equal(proxied.handler.inFlight.size, 0);
});

test('a recording that stored nothing leaves the next request to ask upstream again', async () => {
  let status = 503;
  const remote = upstream({ 'https://registry.npmjs.org/flaky': () => ({ status, body: `status ${status}` }) });
  const recording = await proxy('record', { fetchImpl: remote.fetchImpl });
  const failed = await send(recording.port, 'registry.npmjs.org', '/flaky');
  status = 200;
  const second = await send(recording.port, 'registry.npmjs.org', '/flaky');
  const third = await send(recording.port, 'registry.npmjs.org', '/flaky');
  await recording.close();
  assert.equal(failed.status, 503);
  assert.equal(second.body.toString(), 'status 200');
  assert.equal(third.body.toString(), 'status 200');
  assert.equal(remote.calls.length, 2);
  assert.deepEqual(recording.entries.map((entry) => entry.outcome), ['upstream-error', 'recorded', 'recorded-earlier']);
});

test('an entry this recording stored and then lost, or found cut short, is asked for upstream again, never a miss', async () => {
  const remote = upstream({ 'https://registry.npmjs.org/gone': { headers: { 'content-length': '4' }, body: 'here' } });
  const recording = await proxy('record', { fetchImpl: remote.fetchImpl });
  const file = path.join(recording.dir, cacheKey('GET', 'registry.npmjs.org', '/gone'));
  await send(recording.port, 'registry.npmjs.org', '/gone');
  await until(() => recording.entries.length === 1, 'the recording to be stored');
  rmSync(file);
  const lost = await send(recording.port, 'registry.npmjs.org', '/gone');
  await until(() => recording.entries.length === 2, 'the second recording to be stored');
  // Half written, as another cell's proxy could leave it: the body short of its Content-Length.
  writeFileSync(file, `${readFileSync(file, 'utf8').split('\n')[0]}\nhe`);
  const short = await send(recording.port, 'registry.npmjs.org', '/gone');
  await recording.close();
  for (const answer of [lost, short]) assert.equal(answer.body.toString(), 'here');
  assert.equal(remote.calls.length, 3);
  assert.deepEqual(recording.entries.map((entry) => entry.outcome), ['recorded', 'recorded', 'recorded']);
  assert.equal(readFileSync(file, 'utf8').split('\n')[1], 'here', 'the entry whole again');
});

test('a request waiting for a recording that is gone by the time it reads it asks upstream itself', async () => {
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  const remote = upstream({ 'https://registry.npmjs.org/raced': async () => { await held; return { body: 'raced' }; } });
  const dir = cacheDir();
  const file = path.join(dir, cacheKey('GET', 'registry.npmjs.org', '/raced'));
  const entries = [];
  // Another cell's proxy replacing the entry the moment it is stored, seen here as its removal.
  const log = (entry) => {
    entries.push(entry);
    if (entries.length === 1) rmSync(file);
  };
  const handler = createPackageProxy({ allow: ALLOW, mode: 'record', cacheDir: dir, log, fetchImpl: remote.fetchImpl, retryDelays: [] });
  const both = [exchange('registry.npmjs.org', '/raced'), exchange('registry.npmjs.org', '/raced')];
  for (const { req, res } of both) handler(req, res);
  await until(() => remote.calls.length > 0, 'the first fetch');
  release();
  const answers = await Promise.all(both.map(({ done }) => done));
  await until(() => entries.length === 2, 'both requests to be logged');
  for (const answer of answers) assert.equal(answer.body.toString(), 'raced');
  assert.equal(remote.calls.length, 2);
  assert.deepEqual(entries.map((entry) => entry.outcome), ['recorded', 'recorded']);
  assert.equal(handler.inFlight.size, 0);
});

test('a replayed entry whose body is short of its Content-Length is a miss; one without a Content-Length is whole as it is', async () => {
  const dir = cacheDir();
  const meta = (headers) => JSON.stringify({ status: 200, headers, request: 'GET https://registry.npmjs.org/x' });
  writeFileSync(path.join(dir, cacheKey('GET', 'registry.npmjs.org', '/short')), `${meta({ 'content-length': '10' })}\nhalf`);
  writeFileSync(path.join(dir, cacheKey('GET', 'registry.npmjs.org', '/chunked')), `${meta({})}\nall`);
  const replaying = await proxy('replay', { dir });
  const short = await send(replaying.port, 'registry.npmjs.org', '/short');
  const chunked = await send(replaying.port, 'registry.npmjs.org', '/chunked');
  await replaying.close();
  assert.equal(short.status, 599);
  assert.equal(short.body.toString(), MISS('GET', 'registry.npmjs.org/short'));
  assert.equal(chunked.status, 200);
  assert.equal(chunked.body.toString(), 'all');
  assert.deepEqual(replaying.entries.map((entry) => entry.outcome), ['missed', 'replayed']);
});

test('two proxies on one cache recording one key at once both answer it whole, and leave one whole entry', async () => {
  const dir = cacheDir();
  const body = Buffer.concat(Array.from({ length: 64 }, () => BINARY));
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  // Each proxy's upstream answers in pieces, so the two writes overlap.
  const slow = () => Readable.from((async function* pieces() {
    for (let at = 0; at < body.length; at += 4096) {
      yield body.subarray(at, at + 4096);
      await new Promise((resolve) => setImmediate(resolve));
    }
  })());
  const route = { 'https://registry.npmjs.org/shared': async () => { await held; return { headers: { 'content-length': String(body.length) }, body: slow() }; } };
  const cells = [upstream(route), upstream(route)].map((remote) => {
    const entries = [];
    const handler = createPackageProxy({ allow: ALLOW, mode: 'record', cacheDir: dir, log: (entry) => entries.push(entry), fetchImpl: remote.fetchImpl, retryDelays: [] });
    const asked = exchange('registry.npmjs.org', '/shared');
    handler(asked.req, asked.res);
    return { remote, entries, asked };
  });
  await until(() => cells.every(({ remote }) => remote.calls.length === 1), 'both proxies to ask upstream');
  release();
  const answers = await Promise.all(cells.map(({ asked }) => asked.done));
  await until(() => cells.every(({ entries }) => entries.length === 1), 'both recordings to be logged');
  for (const answer of answers) assert.ok(answer.body.equals(body), 'each client got the whole body');
  const stored = readFileSync(path.join(dir, cacheKey('GET', 'registry.npmjs.org', '/shared')));
  assert.ok(stored.subarray(stored.indexOf(0x0a) + 1).equals(body), 'the entry holds the whole body');
  assert.deepEqual(readdirSync(dir).filter((name) => name.endsWith('.tmp')), [], 'no temporary file left');
});

test('a proxy reading an entry another proxy is still writing sees no entry until it is whole, then all of it', async () => {
  const dir = cacheDir();
  let finish;
  const rest = new Promise((resolve) => { finish = resolve; });
  const remote = upstream({
    'https://registry.npmjs.org/writing': {
      headers: { 'content-length': '10' },
      body: Readable.from((async function* pieces() { yield Buffer.from('first'); await rest; yield Buffer.from('-last'); })()),
    },
  });
  const writer = createPackageProxy({ allow: ALLOW, mode: 'record', cacheDir: dir, log: () => {}, fetchImpl: remote.fetchImpl, retryDelays: [] });
  const writing = exchange('registry.npmjs.org', '/writing');
  writer(writing.req, writing.res);
  await until(() => readdirSync(dir).some((name) => name.endsWith('.tmp')), 'the writer to start its entry');
  const reader = await proxy('replay', { dir });
  const during = await send(reader.port, 'registry.npmjs.org', '/writing');
  finish();
  assert.equal((await writing.done).body.toString(), 'first-last');
  // The client has the whole answer before the entry is renamed into place.
  await until(() => !readdirSync(dir).some((name) => name.endsWith('.tmp')), 'the writer to finish its entry');
  const afterwards = await send(reader.port, 'registry.npmjs.org', '/writing');
  await reader.close();
  assert.equal(during.status, 599, 'no half-written entry is ever answered');
  assert.equal(afterwards.body.toString(), 'first-last');
});

test('a positional POST recorded once is answered again in the order each client asks in', async () => {
  const queries = [{ package: { name: 'b' } }, { package: { name: 'a' } }];
  const remote = upstream({
    'POST https://api.osv.dev/v1/querybatch': (request) => {
      const sent = JSON.parse(request.body.toString());
      return { headers: { 'content-type': 'application/json' }, body: JSON.stringify({ results: sent.queries.map((query) => ({ for: query.package.name })) }) };
    },
  });
  const recording = await proxy('record', { fetchImpl: remote.fetchImpl, allow: ['api.osv.dev'] });
  const ask = (list) => send(recording.port, 'api.osv.dev', '/v1/querybatch', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ queries: list }) });
  const first = await ask(queries);
  const second = await ask([...queries].reverse());
  await recording.close();
  assert.equal(remote.calls.length, 1);
  assert.deepEqual(JSON.parse(first.body).results.map((result) => result.for), ['b', 'a']);
  assert.deepEqual(JSON.parse(second.body).results.map((result) => result.for), ['a', 'b']);
  assert.deepEqual(recording.entries.map((entry) => entry.outcome), ['recorded', 'recorded-earlier']);
});

test('a replay miss answers 599 naming the request and the command that records it, and is logged', async () => {
  const replaying = await proxy('replay');
  const missed = await send(replaying.port, 'registry.npmjs.org', '/left-pad?x=1');
  await replaying.close();
  assert.equal(missed.status, 599);
  assert.equal(missed.body.toString(), MISS('GET', 'registry.npmjs.org/left-pad?x=1'));
  assert.deepEqual(replaying.entries, [
    { service: 'proxy', host: 'registry.npmjs.org', method: 'GET', path: '/left-pad?x=1', status: 599, outcome: 'missed', accept: '', key: cacheKey('GET', 'registry.npmjs.org', '/left-pad?x=1') },
  ]);
});

test('a host off the allow list gets 403, logged as denied, in either mode, and upstream is never asked', async () => {
  for (const mode of ['record', 'replay']) {
    const remote = upstream();
    const running = await proxy(mode, { fetchImpl: remote.fetchImpl });
    const denied = await send(running.port, 'evil.example.org', '/x');
    const nameless = await nameless10(running.port, '/y');
    await running.close();
    assert.equal(denied.status, 403, mode);
    assert.match(denied.body.toString(), /not allowed: evil\.example\.org\/x/);
    assert.match(nameless, /^HTTP\/1\.1 403 /, mode);
    assert.equal(remote.calls.length, 0, mode);
    assert.deepEqual(running.entries, [
      { service: 'proxy', host: 'evil.example.org', method: 'GET', path: '/x', status: 403, outcome: 'denied' },
      { service: 'proxy', host: '', method: 'GET', path: '/y', status: 403, outcome: 'denied' },
    ]);
  }
});

test('github.com is answered for its release downloads alone: followed to the asset host, stored under the first key, replayed', async () => {
  const dir = cacheDir();
  const allow = [...ALLOW, 'github.com', 'release-assets.githubusercontent.com'];
  const download = '/org/tool/releases/download/v1.2.3/tool-linux.tar.gz';
  const remote = upstream({
    [`https://github.com${download}`]: { status: 302, headers: { location: 'https://release-assets.githubusercontent.com/asset/1?sig=2' } },
    'https://release-assets.githubusercontent.com/asset/1?sig=2': { headers: { 'content-type': 'application/octet-stream' }, body: BINARY },
  });
  const recording = await proxy('record', { dir, fetchImpl: remote.fetchImpl, allow });
  const live = await send(recording.port, 'github.com', download);
  await recording.close();
  assert.equal(live.status, 200);
  assert.deepEqual(live.body, BINARY);
  assert.deepEqual(readdirSync(dir), [cacheKey('GET', 'github.com', download)]);
  assert.deepEqual(recording.entries, [
    { service: 'proxy', host: 'github.com', method: 'GET', path: download, status: 200, outcome: 'recorded', accept: '', key: cacheKey('GET', 'github.com', download) },
  ]);
  const replaying = await proxy('replay', { dir, allow });
  const replayed = await send(replaying.port, 'github.com', download);
  await replaying.close();
  assert.deepEqual(replayed.body, BINARY);
});

test('any other github.com path is denied, asked or reached by a redirect, in either mode, and upstream is never asked for it', async () => {
  const allow = [...ALLOW, 'github.com'];
  for (const mode of ['record', 'replay']) {
    const remote = upstream({ 'https://nodejs.org/to-github': { status: 302, headers: { location: 'https://github.com/org/tool/archive/main.tar.gz' } } });
    const running = await proxy(mode, { fetchImpl: remote.fetchImpl, allow });
    const asked = await send(running.port, 'github.com', '/org/tool/archive/main.tar.gz');
    const page = await send(running.port, 'github.com', '/org/tool/releases');
    await send(running.port, 'nodejs.org', '/to-github');
    await running.close();
    assert.equal(asked.status, 403, mode);
    assert.match(asked.body.toString(), /not allowed: github\.com\/org\/tool\/archive\/main\.tar\.gz - .*github\.com \(release downloads alone\)/);
    assert.equal(page.status, 403, mode);
    assert.deepEqual(remote.calls.map((call) => call.url).filter((url) => url.startsWith('https://github.com')), [], mode);
    assert.deepEqual(running.entries.filter((entry) => entry.host === 'github.com').map((entry) => [entry.path, entry.status, entry.outcome]), [
      ['/org/tool/archive/main.tar.gz', 403, 'denied'],
      ['/org/tool/releases', 403, 'denied'],
      ...(mode === 'record' ? [['/org/tool/archive/main.tar.gz', 403, 'denied']] : []),
    ], mode);
  }
});

test('storage.googleapis.com is answered for Chrome for Testing alone: its downloads recorded and replayed, any other bucket denied', async () => {
  const allow = [...ALLOW, 'storage.googleapis.com'];
  const shell = '/chrome-for-testing-public/158.0.8127.88/linux64/chrome-headless-shell-linux64.zip';
  const dir = cacheDir();
  const remote = upstream({ [`https://storage.googleapis.com${shell}`]: { body: 'zip' } });
  const recording = await proxy('record', { dir, fetchImpl: remote.fetchImpl, allow });
  const recorded = await send(recording.port, 'storage.googleapis.com', shell);
  const other = await send(recording.port, 'storage.googleapis.com', '/some-bucket/secret.txt');
  await recording.close();
  assert.equal(recorded.status, 200);
  assert.equal(other.status, 403);
  assert.match(other.body.toString(), /storage\.googleapis\.com \(Chrome for Testing downloads alone\)/);
  assert.deepEqual(remote.calls.map((call) => call.url), [`https://storage.googleapis.com${shell}`]);
  const replaying = await proxy('replay', { dir, allow });
  const again = await send(replaying.port, 'storage.googleapis.com', shell);
  await replaying.close();
  assert.equal(again.body.toString(), 'zip');
});

test('a target with dot segments, plain or encoded, or one a URL would rewrite, is denied for every host in either mode, and upstream is never asked', async () => {
  const allow = [...ALLOW, 'github.com'];
  const targets = [
    ['github.com', '/a/b/releases/download/../../../evil/x'],
    ['github.com', '/a/b/releases/download/%2e%2e/%2E%2e/.%2e/evil/x'],
    ['github.com', '/a/b/releases/download/./x'],
    ['registry.npmjs.org', '/left-pad/../evil'],
    ['registry.npmjs.org', '/left-pad\\..\\evil'],
    ['registry.npmjs.org', '//'],
    ['registry.npmjs.org', 'https://evil.example/x'],
    ['registry.npmjs.org', '//evil.example/x'],
    ['registry.npmjs.org', '*'],
  ];
  for (const mode of ['record', 'replay']) {
    const remote = upstream();
    const running = await proxy(mode, { fetchImpl: remote.fetchImpl, allow });
    const answers = [];
    for (const [host, target] of targets) answers.push(await send(running.port, host, target));
    await running.close();
    assert.deepEqual(answers.map((answer) => answer.status), targets.map(() => 403), mode);
    assert.match(answers[0].body.toString(), /not allowed: github\.com\/a\/b\/releases\/download\/\.\.\/\.\.\/\.\.\/evil\/x - a request path with dot segments/);
    assert.deepEqual(remote.calls, [], mode);
    assert.deepEqual(running.entries.map((entry) => [entry.host, entry.path, entry.status, entry.outcome]),
      targets.map(([host, target]) => [host, target, 403, 'denied']), mode);
  }
});

test('well-formed percent-encoding a URL keeps is forwarded as it came; a malformed escape, an encoded separator hiding a dot segment, or one on a host whose paths are limited, is denied', async () => {
  const allow = [...ALLOW, 'github.com', 'storage.googleapis.com'];
  const accepted = [
    ['registry.npmjs.org', '/@scope%2fname'],
    ['registry.npmjs.org', '/@scope%2Fname/-/name-1.0.0.tgz'],
    ['registry.npmjs.org', '/@scope/name'],
    ['registry.npmjs.org', '/caf%C3%A9'],
    ['registry.npmjs.org', '/a%20b?q=a%20b'],
    ['registry.npmjs.org', '/a%2e%2eb/c..d'],
    ['registry.npmjs.org', '/x?path=..%2F..%2Fevil'],
    ['github.com', '/org/tool/releases/download/v1/my%20tool%C3%A9.tgz'],
    ['storage.googleapis.com', '/chrome-for-testing-public/1.0/mac%2Dx64/chrome.zip'],
  ];
  const refused = [
    ['registry.npmjs.org', '/a%zz'],
    ['registry.npmjs.org', '/a%'],
    ['registry.npmjs.org', '/a%2'],
    ['registry.npmjs.org', '/x?q=%G0'],
    ['registry.npmjs.org', '/x/%2e%2e%2fevil'],
    ['registry.npmjs.org', '/x%2F%2E%2E%2Fevil'],
    ['registry.npmjs.org', '/x/.%2e%5Cevil'],
    ['registry.npmjs.org', '/a^b'],
    ['registry.npmjs.org', '/a{b}'],
    ['github.com', '/org%2ftool/x/releases/download/v1/a.tgz'],
    ['github.com', '/org/tool/releases/download/v1%2Fa.tgz'],
    ['github.com', '/org/tool/releases/download/v1%5ca.tgz'],
    ['storage.googleapis.com', '/chrome-for-testing-public%2f..%2fother/x'],
  ];
  for (const mode of ['record', 'replay']) {
    const remote = upstream();
    const running = await proxy(mode, { fetchImpl: remote.fetchImpl, allow });
    const accepting = [];
    for (const [host, target] of accepted) accepting.push(await send(running.port, host, target));
    const refusing = [];
    for (const [host, target] of refused) refusing.push(await send(running.port, host, target));
    await running.close();
    const expected = mode === 'record' ? 404 : 599;
    assert.deepEqual(accepting.map((answer) => answer.status), accepted.map(() => expected), `${mode}: accepted, then upstream's 404 or a replay miss`);
    assert.deepEqual(refusing.map((answer) => answer.status), refused.map(() => 403), mode);
    assert.match(refusing[0].body.toString(), /a malformed escape or an encoded separator that changes its path/);
    // An accepted request is logged once its answer is stored, which may come after a later denial.
    assert.deepEqual(running.entries.filter((entry) => entry.outcome === 'denied').map((entry) => [entry.host, entry.path]), refused, mode);
    if (mode === 'record') {
      assert.deepEqual(remote.calls.map((call) => call.url), accepted.map(([host, target]) => `https://${host}${target}`), 'each accepted target goes upstream exactly as it came');
    }
  }
});

test('a redirect whose Location carries dot segments, plain or encoded, is denied and not followed', async () => {
  const allow = [...ALLOW, 'github.com'];
  const download = '/org/tool/releases/download/v1/tool.tgz';
  const locations = [
    'https://github.com/org/tool/releases/download/../../../evil/x',
    'https://github.com/org/tool/releases/download/%2e%2e/%2E%2E/%2e%2e/evil/x',
    '../../../evil/x',
  ];
  for (const location of locations) {
    const remote = upstream({ [`https://github.com${download}`]: { status: 302, headers: { location } } });
    const running = await proxy('record', { fetchImpl: remote.fetchImpl, allow });
    const answer = await send(running.port, 'github.com', download);
    await running.close();
    assert.equal(answer.status, 403, location);
    assert.match(answer.body.toString(), /a redirect from https:\/\/github\.com\/org\/tool\/releases\/download\/v1\/tool\.tgz to a location with dot segments/, location);
    assert.deepEqual(remote.calls.map((call) => call.url), [`https://github.com${download}`], location);
    assert.deepEqual(running.entries.map((entry) => entry.outcome), ['denied'], location);
    assert.deepEqual(readdirSync(running.dir), [], location);
  }
});

test('dot segments in the query or fragment of a redirect are not path segments: the redirect is followed', async () => {
  const remote = upstream({
    'https://nodejs.org/a': { status: 302, headers: { location: '/b?next=/../c#/../d' } },
    'https://nodejs.org/b?next=/../c#/../d': { status: 200, body: 'b' },
  });
  const running = await proxy('record', { fetchImpl: remote.fetchImpl });
  const answer = await send(running.port, 'nodejs.org', '/a');
  await running.close();
  assert.equal(answer.status, 200);
  assert.equal(answer.body.toString(), 'b');
});

test('in record mode an upstream 5xx is passed through with its status and body, logged, and not stored', async () => {
  const dir = cacheDir();
  const remote = upstream({ 'https://registry.npmjs.org/busy': { status: 503, headers: { 'retry-after': '1' }, body: 'try later' } });
  const recording = await proxy('record', { dir, fetchImpl: remote.fetchImpl });
  const answer = await send(recording.port, 'registry.npmjs.org', '/busy');
  await recording.close();
  assert.equal(answer.status, 503);
  assert.equal(answer.body.toString(), 'try later');
  assert.equal(answer.headers['retry-after'], '1');
  assert.deepEqual(recording.entries, [
    {
      service: 'proxy', host: 'registry.npmjs.org', method: 'GET', path: '/busy', status: 503, outcome: 'upstream-error',
      from: 'https://registry.npmjs.org/busy',
    },
  ]);
  assert.deepEqual(readdirSync(dir), []);
});

test('storedStatus keeps a 2xx, a 3xx, a 404 and a 410, and no other status', () => {
  for (const status of [200, 204, 206, 301, 304, 399, 404, 410]) assert.equal(storedStatus(status), true, String(status));
  for (const status of [100, 199, 400, 401, 403, 405, 407, 408, 429, 500, 503]) assert.equal(storedStatus(status), false, String(status));
});

test('in record mode a 401, 403, 408 or 429 is passed through, logged as an upstream error, and not stored; a 410 is recorded', async () => {
  for (const status of [401, 403, 408, 429]) {
    const dir = cacheDir();
    const remote = upstream({ 'https://registry.npmjs.org/limited': { status, headers: { 'retry-after': '1' }, body: 'not now' } });
    const recording = await proxy('record', { dir, fetchImpl: remote.fetchImpl });
    const answer = await send(recording.port, 'registry.npmjs.org', '/limited');
    await recording.close();
    assert.equal(answer.status, status);
    assert.equal(answer.body.toString(), 'not now', String(status));
    assert.deepEqual(recording.entries, [
      {
        service: 'proxy', host: 'registry.npmjs.org', method: 'GET', path: '/limited', status, outcome: 'upstream-error',
        from: 'https://registry.npmjs.org/limited',
      },
    ], String(status));
    assert.deepEqual(readdirSync(dir), [], String(status));
  }
  const dir = cacheDir();
  const remote = upstream({ 'https://registry.npmjs.org/removed': { status: 410, body: 'gone' } });
  const recording = await proxy('record', { dir, fetchImpl: remote.fetchImpl });
  const answer = await send(recording.port, 'registry.npmjs.org', '/removed');
  await recording.close();
  assert.equal(answer.status, 410);
  assert.equal(recording.entries[0].outcome, 'recorded');
  assert.deepEqual(readdirSync(dir), [cacheKey('GET', 'registry.npmjs.org', '/removed')]);
});

test('a request waiting for a recording that got a 429 is answered the same way, and nothing is stored', async () => {
  const dir = cacheDir();
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  const remote = upstream({ 'https://registry.npmjs.org/limited': async () => { await held; return { status: 429, body: 'slow down' }; } });
  const entries = [];
  const handler = createPackageProxy({ allow: ALLOW, mode: 'record', cacheDir: dir, log: (entry) => entries.push(entry), fetchImpl: remote.fetchImpl, retryDelays: [] });
  // Handed over in one tick, the second is a waiter whatever the machine's
  // load: no pair of sockets, and no wait of any length, can promise that.
  const both = [exchange('registry.npmjs.org', '/limited'), exchange('registry.npmjs.org', '/limited')];
  for (const { req, res } of both) handler(req, res);
  await until(() => remote.calls.length > 0, 'the first request to go upstream');
  release();
  const answers = await Promise.all(both.map(({ done }) => done));
  await until(() => entries.length === 2, 'both requests to be logged');
  assert.deepEqual(answers.map((answer) => answer.status), [429, 429]);
  assert.equal(answers[0].body.toString(), 'slow down');
  assert.equal(answers[1].body.toString(), 'upstream error: https://registry.npmjs.org/limited answered 429');
  assert.equal(remote.calls.length, 1);
  assert.deepEqual(entries.map((entry) => entry.outcome), ['upstream-error', 'upstream-error']);
  assert.equal(handler.inFlight.size, 0);
  assert.deepEqual(readdirSync(dir), []);
});

test('an entry that cannot be written drops the upstream connection at once, not after the upstream timeout', async () => {
  const body = new Readable({ read() {} });
  const remote = upstream({ 'https://registry.npmjs.org/stuck': { body } });
  const recording = await proxy('record', { dir: path.join(scratch, 'no-such-cache', 'below'), fetchImpl: remote.fetchImpl });
  const answer = await send(recording.port, 'registry.npmjs.org', '/stuck');
  await recording.close();
  assert.ok(answer.error || answer.status === 200, 'the client was answered or cut off');
  assert.equal(body.destroyed, true, 'the upstream body was left open');
  assert.equal(recording.entries[0].outcome, 'upstream-error');
  assert.match(recording.entries[0].reason, /ENOENT/);
});

test('an upstream that cannot be reached gives 502, logged with the reason', async () => {
  const fetchImpl = async () => { throw new Error('getaddrinfo ENOTFOUND registry.npmjs.org'); };
  const recording = await proxy('record', { fetchImpl });
  const answer = await send(recording.port, 'registry.npmjs.org', '/gone');
  await recording.close();
  assert.equal(answer.status, 502);
  assert.match(answer.body.toString(), /ENOTFOUND/);
  assert.equal(recording.entries[0].outcome, 'upstream-error');
  assert.equal(recording.entries[0].status, 502);
  assert.match(recording.entries[0].reason, /ENOTFOUND/);
});

/** An error as node gives it for CODE. */
function failure(code) {
  return Object.assign(new Error(`queryA ${code} registry.npmjs.org`), { code });
}

/** An upstream that fails with each of FAILURES in turn (an error code, or a status to answer), then answers 200 'ok'. */
function flaky(...failures) {
  let calls = 0;
  const fetchImpl = async () => {
    const next = failures[calls];
    calls += 1;
    if (typeof next === 'string') throw failure(next);
    const status = next ?? 200;
    return { status, headers: {}, body: Readable.from([Buffer.from(status === 200 ? 'ok' : 'busy')]) };
  };
  return { fetchImpl, calls: () => calls };
}

test('the retry delays are bounded: a few tries over seconds, not minutes', () => {
  assert.ok(RETRY_DELAYS_MS.length >= 2 && RETRY_DELAYS_MS.length <= 4, String(RETRY_DELAYS_MS));
  assert.ok(RETRY_DELAYS_MS.reduce((sum, delay) => sum + delay, 0) <= 10_000, String(RETRY_DELAYS_MS));
});

test('a lookup timeout, a refused connection or a server failure is tried again for any method, and the answer recorded once', async () => {
  for (const [code, method] of [['ETIMEOUT', 'GET'], ['EAI_AGAIN', 'POST'], ['ECONNREFUSED', 'PUT'], ['ESERVFAIL', 'GET']]) {
    const remote = flaky(code, code);
    const recording = await proxy('record', { fetchImpl: remote.fetchImpl, retryDelays: [1, 1, 1] });
    const answer = await send(recording.port, 'registry.npmjs.org', '/is-number', { method, body: method === 'GET' ? undefined : 'x' });
    await recording.close();
    assert.equal(answer.status, 200, code);
    assert.equal(remote.calls(), 3, code);
    assert.deepEqual(recording.entries.map((entry) => entry.outcome), ['recorded'], code);
  }
});

test('a transient failure that outlasts every retry is answered 502, its reason naming the tries', async () => {
  const remote = flaky('ETIMEOUT', 'ETIMEOUT', 'ETIMEOUT');
  const recording = await proxy('record', { fetchImpl: remote.fetchImpl, retryDelays: [1, 1] });
  const answer = await send(recording.port, 'registry.npmjs.org', '/pnpm');
  await recording.close();
  assert.equal(answer.status, 502);
  assert.equal(remote.calls(), 3);
  assert.equal(recording.entries.length, 1);
  assert.equal(recording.entries[0].outcome, 'upstream-error');
  assert.match(recording.entries[0].reason, /queryA ETIMEOUT registry\.npmjs\.org \(after 3 tries\)$/);
});

test('a reset connection and a 502, 503 or 504 are tried again for a GET or a HEAD, never for a POST', async () => {
  for (const [failing, method] of [['ECONNRESET', 'GET'], ['ETIMEDOUT', 'HEAD'], [502, 'GET'], [503, 'HEAD'], [504, 'GET']]) {
    const remote = flaky(failing);
    const recording = await proxy('record', { fetchImpl: remote.fetchImpl, retryDelays: [1] });
    const answer = await send(recording.port, 'registry.npmjs.org', '/x', { method });
    await recording.close();
    assert.equal(answer.status, 200, `${failing} ${method}`);
    assert.equal(remote.calls(), 2, `${failing} ${method}`);
  }
  for (const failing of ['ECONNRESET', 503]) {
    const remote = flaky(failing);
    const recording = await proxy('record', { fetchImpl: remote.fetchImpl, retryDelays: [1] });
    const answer = await send(recording.port, 'registry.npmjs.org', '/-/npm/v1/security/audits', { method: 'POST', body: '{}' });
    await recording.close();
    assert.equal(answer.status, failing === 503 ? 503 : 502, String(failing));
    assert.equal(remote.calls(), 1, String(failing));
  }
});

test('a 503 that outlasts every retry is passed through as the last answer', async () => {
  const remote = flaky(503, 503);
  const recording = await proxy('record', { fetchImpl: remote.fetchImpl, retryDelays: [1] });
  const answer = await send(recording.port, 'registry.npmjs.org', '/busy');
  await recording.close();
  assert.equal(answer.status, 503);
  assert.equal(answer.body.toString(), 'busy');
  assert.equal(remote.calls(), 2);
  assert.equal(recording.entries[0].outcome, 'upstream-error');
});

test('a failure that does not pass, such as a name that does not exist, is not tried again', async () => {
  const remote = flaky('ENOTFOUND');
  const recording = await proxy('record', { fetchImpl: remote.fetchImpl, retryDelays: [1, 1] });
  const answer = await send(recording.port, 'registry.npmjs.org', '/gone');
  await recording.close();
  assert.equal(answer.status, 502);
  assert.equal(remote.calls(), 1);
  assert.doesNotMatch(recording.entries[0].reason, /tries/);
});

test('an answer cut short breaks the client connection and leaves no entry and no temporary file', async () => {
  const dir = cacheDir();
  const broken = () => ({
    headers: { 'content-length': '100' },
    body: new Readable({
      read() {
        this.push(Buffer.from('half'));
        setImmediate(() => this.destroy(new Error('connection reset')));
      },
    }),
  });
  const recording = await proxy('record', { dir, fetchImpl: upstream({ 'https://registry.npmjs.org/cut': broken }).fetchImpl });
  const answer = await send(recording.port, 'registry.npmjs.org', '/cut');
  await recording.close();
  assert.ok(answer.error, 'the client saw a whole answer');
  assert.equal(recording.entries[0].outcome, 'upstream-error');
  assert.equal(recording.entries[0].reason, 'connection reset');
  assert.deepEqual(readdirSync(dir), []);
});

test('a client that goes away before its request is read is not answered or logged', async () => {
  const remote = upstream();
  const recording = await proxy('record', { fetchImpl: remote.fetchImpl });
  const socket = net.connect(recording.port, '127.0.0.1');
  await new Promise((resolve) => socket.once('connect', resolve));
  socket.write('POST /-/npm/v1/security/audits HTTP/1.1\r\nhost: registry.npmjs.org\r\ncontent-length: 100\r\n\r\nshort');
  // The proxy has the request, its body still owed, before the client goes.
  await until(() => recording.taken() === 1, 'the proxy to take the request');
  socket.destroy();
  // Every answer begun has ended: whatever the proxy did with a body that broke off, it has done.
  await recording.idle();
  await recording.close({ settle: false });
  assert.equal(remote.calls.length, 0);
  assert.deepEqual(recording.entries, []);
});

test('a redirect to an allowed host is followed, and the final answer stored under the first key', async () => {
  const dir = cacheDir();
  const remote = upstream({
    'https://nodejs.org/dist/latest': { status: 302, headers: { location: '/dist/v1/' } },
    'https://nodejs.org/dist/v1/': { status: 301, headers: { location: 'https://registry.npmjs.org/final?q=1' } },
    'https://registry.npmjs.org/final?q=1': { headers: { 'content-type': 'text/plain' }, body: 'arrived' },
  });
  const recording = await proxy('record', { dir, fetchImpl: remote.fetchImpl });
  const live = await send(recording.port, 'nodejs.org', '/dist/latest');
  await recording.close();
  assert.equal(live.status, 200);
  assert.equal(live.body.toString(), 'arrived');
  assert.deepEqual(remote.calls.map((call) => call.url), [
    'https://nodejs.org/dist/latest', 'https://nodejs.org/dist/v1/', 'https://registry.npmjs.org/final?q=1',
  ]);
  assert.deepEqual(recording.entries, [
    { service: 'proxy', host: 'nodejs.org', method: 'GET', path: '/dist/latest', status: 200, outcome: 'recorded', accept: '', key: cacheKey('GET', 'nodejs.org', '/dist/latest') },
  ]);
  assert.deepEqual(readdirSync(dir), [cacheKey('GET', 'nodejs.org', '/dist/latest')]);
  const replaying = await proxy('replay', { dir });
  const replayed = await send(replaying.port, 'nodejs.org', '/dist/latest');
  await replaying.close();
  assert.equal(replayed.body.toString(), 'arrived');
});

test('a 303 is followed with a GET and no body; other redirects keep the method and the body', async () => {
  const remote = upstream({
    'POST https://registry.npmjs.org/-/search': { status: 307, headers: { location: '/-/search2' } },
    'POST https://registry.npmjs.org/-/search2': { status: 303, headers: { location: '/-/result' } },
    'GET https://registry.npmjs.org/-/result': { body: 'found' },
  });
  const recording = await proxy('record', { fetchImpl: remote.fetchImpl });
  const live = await send(recording.port, 'registry.npmjs.org', '/-/search', { method: 'POST', body: 'query' });
  await recording.close();
  assert.equal(live.body.toString(), 'found');
  assert.deepEqual(remote.calls.map((call) => [call.method, call.body.toString()]), [['POST', 'query'], ['POST', 'query'], ['GET', '']]);
});

test('a redirect to a host off the allow list is refused with 403 and logged as denied under that host', async () => {
  const dir = cacheDir();
  const remote = upstream({ 'https://nodejs.org/away': { status: 302, headers: { location: 'https://cdn.example.net/file?sig=1' } } });
  const recording = await proxy('record', { dir, fetchImpl: remote.fetchImpl });
  const answer = await send(recording.port, 'nodejs.org', '/away');
  await recording.close();
  assert.equal(answer.status, 403);
  assert.match(answer.body.toString(), /not allowed: cdn\.example\.net\/file\?sig=1 \(a redirect from https:\/\/nodejs\.org\/away\)/);
  assert.equal(remote.calls.length, 1);
  assert.deepEqual(recording.entries, [
    { service: 'proxy', host: 'cdn.example.net', method: 'GET', path: '/file?sig=1', status: 403, outcome: 'denied' },
  ]);
  assert.deepEqual(readdirSync(dir), []);
});

test('a redirect to something that is not a URL, and one too many, are upstream errors', async () => {
  const remote = upstream({
    'https://nodejs.org/bad': { status: 302, headers: { location: 'https://[not-a-host' } },
    'https://nodejs.org/loop': { status: 302, headers: { location: '/loop' } },
  });
  const recording = await proxy('record', { fetchImpl: remote.fetchImpl });
  const bad = await send(recording.port, 'nodejs.org', '/bad');
  const loop = await send(recording.port, 'nodejs.org', '/loop');
  await recording.close();
  assert.equal(bad.status, 502);
  assert.match(bad.body.toString(), /redirects to https:\/\/\[not-a-host, which is not a URL/);
  assert.equal(loop.status, 502);
  assert.match(loop.body.toString(), new RegExp(`more than ${MAX_REDIRECTS} redirects`));
  assert.equal(remote.calls.filter((call) => call.url === 'https://nodejs.org/loop').length, MAX_REDIRECTS + 1);
  assert.deepEqual(recording.entries.map((entry) => [entry.outcome, entry.status]), [['upstream-error', 502], ['upstream-error', 502]]);
});

test('a redirect keeps the Authorization and Cookie headers on the same host and drops them for another', async () => {
  const allow = [...ALLOW, 'github.com', 'objects.githubusercontent.com'];
  const download = '/org/tool/releases/download/v1/tool.tgz';
  const remote = upstream({
    [`https://github.com${download}`]: { status: 302, headers: { location: '/org/tool/releases/download/v1/tool-2.tgz' } },
    'https://github.com/org/tool/releases/download/v1/tool-2.tgz': { status: 302, headers: { location: 'https://objects.githubusercontent.com/asset?sig=1' } },
    'https://objects.githubusercontent.com/asset?sig=1': { body: 'asset' },
  });
  const recording = await proxy('record', { fetchImpl: remote.fetchImpl, allow });
  const answer = await send(recording.port, 'github.com', download, { headers: { authorization: 'Bearer secret', cookie: 'session=1', 'user-agent': 'curl' } });
  await recording.close();
  assert.equal(answer.body.toString(), 'asset');
  assert.deepEqual(remote.calls.map((call) => [call.url, call.headers.authorization, call.headers.cookie, call.headers['user-agent']]), [
    [`https://github.com${download}`, 'Bearer secret', 'session=1', 'curl'],
    ['https://github.com/org/tool/releases/download/v1/tool-2.tgz', 'Bearer secret', 'session=1', 'curl'],
    ['https://objects.githubusercontent.com/asset?sig=1', undefined, undefined, 'curl'],
  ]);
});

test('a redirect without a location is an answer, stored as it is', async () => {
  const dir = cacheDir();
  const remote = upstream({ 'https://nodejs.org/nowhere': { status: 302, body: 'no location' } });
  const recording = await proxy('record', { dir, fetchImpl: remote.fetchImpl });
  const answer = await send(recording.port, 'nodejs.org', '/nowhere');
  await recording.close();
  assert.equal(answer.status, 302);
  assert.equal(recording.entries[0].outcome, 'recorded');
  assert.equal(readdirSync(dir).length, 1);
});

test('the client headers go upstream minus hop-by-hop, conditional and range headers, asking for the body unencoded', async () => {
  const remote = upstream({ 'https://registry.npmjs.org/react': { body: '{}' } });
  const recording = await proxy('record', { fetchImpl: remote.fetchImpl });
  await send(recording.port, 'registry.npmjs.org', '/react', {
    headers: {
      accept: 'application/vnd.npm.install-v1+json',
      'user-agent': 'pnpm/10',
      'accept-encoding': 'gzip, br',
      'if-none-match': '"old"',
      'if-modified-since': 'Mon, 01 Dec 2026 00:00:00 GMT',
      range: 'bytes=0-1',
      connection: 'keep-alive',
    },
  });
  await recording.close();
  const [call] = remote.calls;
  assert.equal(call.method, 'GET');
  assert.equal(call.url, 'https://registry.npmjs.org/react');
  assert.deepEqual(call.headers, {
    accept: 'application/vnd.npm.install-v1+json',
    'user-agent': 'pnpm/10',
    'accept-encoding': 'identity',
  });
  assert.deepEqual(call.body, Buffer.alloc(0));
});

test('a corrupt or unreadable entry counts as a miss', async () => {
  const dir = cacheDir();
  writeFileSync(path.join(dir, cacheKey('GET', 'registry.npmjs.org', '/no-line')), 'no newline here');
  writeFileSync(path.join(dir, cacheKey('GET', 'registry.npmjs.org', '/bad-json')), '{not json\nbody');
  mkdirSync(path.join(dir, cacheKey('GET', 'registry.npmjs.org', '/a-directory')));
  const replaying = await proxy('replay', { dir });
  const answers = [];
  for (const where of ['/no-line', '/bad-json', '/a-directory']) answers.push(await send(replaying.port, 'registry.npmjs.org', where));
  await replaying.close();
  assert.deepEqual(answers.map((answer) => answer.status), [599, 599, 599]);
  assert.deepEqual(replaying.entries.map((entry) => entry.outcome), ['missed', 'missed', 'missed']);
});

test('two recordings of one key at once leave one whole entry and no temporary file', async () => {
  const dir = cacheDir();
  const size = 2 * 1024 * 1024;
  let turn = 0;
  const remote = upstream({
    'https://repo1.maven.org/big.zip': () => {
      turn += 1;
      const letter = turn === 1 ? 'a' : 'b';
      const chunk = Buffer.alloc(64 * 1024, letter);
      let sent = 0;
      return {
        headers: { 'content-length': String(size) },
        body: new Readable({
          read() {
            sent += chunk.length;
            this.push(chunk);
            if (sent >= size) this.push(null);
          },
        }),
      };
    },
  });
  const recording = await proxy('record', { dir, fetchImpl: remote.fetchImpl });
  const answers = await Promise.all([send(recording.port, 'repo1.maven.org', '/big.zip'), send(recording.port, 'repo1.maven.org', '/big.zip')]);
  await recording.close();
  assert.deepEqual(answers.map((answer) => answer.body.length), [size, size]);
  assert.deepEqual(readdirSync(dir), [cacheKey('GET', 'repo1.maven.org', '/big.zip')]);
  const replaying = await proxy('replay', { dir });
  const replayed = await send(replaying.port, 'repo1.maven.org', '/big.zip');
  await replaying.close();
  assert.equal(replayed.body.length, size);
  const first = replayed.body[0];
  assert.ok(replayed.body.every((byte) => byte === first), 'the entry mixes two answers');
});

test('a client that goes away during a replay does not stop the proxy', async () => {
  const dir = cacheDir();
  const big = Buffer.alloc(8 * 1024 * 1024, 'z');
  const recording = await proxy('record', { dir, fetchImpl: upstream({ 'https://repo1.maven.org/huge.zip': { body: big } }).fetchImpl });
  await send(recording.port, 'repo1.maven.org', '/huge.zip');
  await recording.close();
  const replaying = await proxy('replay', { dir });
  await new Promise((resolve) => {
    const request = http.request({ host: '127.0.0.1', port: replaying.port, path: '/huge.zip', headers: { host: 'repo1.maven.org' } }, (response) => {
      response.once('data', () => {
        request.destroy();
        resolve();
      });
    });
    request.on('error', () => {});
    request.end();
  });
  const again = await send(replaying.port, 'repo1.maven.org', '/huge.zip');
  await replaying.close();
  assert.equal(again.body.length, big.length);
});

test('resolverLookup answers one address or all of them, from the resolver it is given', async () => {
  const running = await startSink({ address: '10.20.30.40', bind: '127.0.0.1', ports: { dns: 0, http: 0, https: 0 }, log: () => {} });
  try {
    const resolver = new Resolver({ timeout: 2000, tries: 1 });
    resolver.setServers([`127.0.0.1:${running.ports.dns}`]);
    const lookup = resolverLookup(resolver);
    const one = await new Promise((resolve) => lookup('registry.npmjs.org', {}, (...result) => resolve(result)));
    assert.deepEqual(one, [null, '10.20.30.40', 4]);
    const all = await new Promise((resolve) => lookup('registry.npmjs.org', { all: true }, (...result) => resolve(result)));
    assert.deepEqual(all, [null, [{ address: '10.20.30.40', family: 4 }]]);
  } finally {
    await running.close();
  }
});

test('resolverLookup passes a failed lookup on', async () => {
  const failure = Object.assign(new Error('queryA ENOTFOUND nowhere'), { code: 'ENOTFOUND' });
  const lookup = resolverLookup({ resolve4: async () => { throw failure; } });
  const [error] = await new Promise((resolve) => lookup('nowhere', {}, (...result) => resolve(result)));
  assert.equal(error, failure);
});

/** RESOLVER's resolve4, counting its calls; each call takes the next of ANSWERS (an address list, or an Error to reject with, or a promise). */
function countingResolver(...answers) {
  const asked = [];
  return {
    asked,
    resolve4: (hostname) => {
      const answer = answers[asked.length];
      asked.push(hostname);
      if (answer instanceof Promise) return answer;
      return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
    },
  };
}

/** Look HOSTNAME up through LOOKUP; resolves to the callback's arguments. */
function lookUp(lookup, hostname) {
  return new Promise((resolve) => lookup(hostname, {}, (...result) => resolve(result)));
}

test('resolverLookup asks once per host and TTL: lookups at once share the answer, later ones reuse it, and an expired one asks again', async () => {
  let clock = 1000;
  const resolver = countingResolver(['10.0.0.1'], ['10.0.0.2'], ['10.0.0.3']);
  const lookup = resolverLookup(resolver, { ttl: 100, now: () => clock });
  const together = await Promise.all([lookUp(lookup, 'registry.npmjs.org'), lookUp(lookup, 'registry.npmjs.org')]);
  assert.deepEqual(together, [[null, '10.0.0.1', 4], [null, '10.0.0.1', 4]]);
  clock += 99;
  assert.deepEqual(await lookUp(lookup, 'registry.npmjs.org'), [null, '10.0.0.1', 4]);
  assert.deepEqual(await lookUp(lookup, 'nodejs.org'), [null, '10.0.0.2', 4]);
  clock += 1;
  assert.deepEqual(await lookUp(lookup, 'registry.npmjs.org'), [null, '10.0.0.3', 4]);
  assert.deepEqual(resolver.asked, ['registry.npmjs.org', 'nodejs.org', 'registry.npmjs.org']);
  assert.ok(LOOKUP_TTL_MS >= 60_000, 'a lookup is kept for at least a minute');
});

test('resolverLookup keeps no failed lookup: the next asks again, and a late failure leaves a newer answer alone', async () => {
  const timeout = failure('ETIMEOUT');
  const resolver = countingResolver(timeout, ['10.0.0.1']);
  const lookup = resolverLookup(resolver);
  assert.deepEqual(await lookUp(lookup, 'registry.npmjs.org'), [timeout]);
  assert.deepEqual(await lookUp(lookup, 'registry.npmjs.org'), [null, '10.0.0.1', 4]);
  assert.equal(resolver.asked.length, 2);

  let fail;
  const slow = new Promise((resolve, reject) => { fail = reject; });
  let clock = 0;
  const racing = countingResolver(slow, ['10.0.0.9']);
  const expiring = resolverLookup(racing, { ttl: 10, now: () => clock });
  const first = lookUp(expiring, 'nodejs.org');
  clock = 20;
  assert.deepEqual(await lookUp(expiring, 'nodejs.org'), [null, '10.0.0.9', 4]);
  fail(timeout);
  assert.deepEqual(await first, [timeout]);
  assert.deepEqual(await lookUp(expiring, 'nodejs.org'), [null, '10.0.0.9', 4]);
  assert.equal(racing.asked.length, 2);
});

/** A TLS server with the test certificate on loopback; HANDLER answers, SERVERNAMES collects SNI. */
async function tlsServer(handler) {
  const servernames = [];
  const server = https.createServer({
    cert: tlsFiles.cert,
    key: tlsFiles.key,
    SNICallback: (name, callback) => {
      servernames.push(name);
      callback(null, null);
    },
  }, handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    port: server.address().port,
    servernames,
    close: () => new Promise((resolve) => { server.closeAllConnections(); server.close(() => resolve()); }),
  };
}

/** A lookup that answers every name with loopback. */
const loopback = (hostname, options, callback) => {
  if (options.all) callback(null, [{ address: '127.0.0.1', family: 4 }]);
  else callback(null, '127.0.0.1', 4);
};

test('upstreamFetch asks the real host by name, and returns the status, the headers and the body as sent', async () => {
  const zipped = gzipSync(Buffer.from('compressed on the wire'));
  const seen = [];
  const server = await tlsServer((req, res) => {
    let received = '';
    req.on('data', (chunk) => { received += chunk; });
    req.on('end', () => {
      seen.push({ method: req.method, url: req.url, host: req.headers.host, accept: req.headers.accept, body: received });
      res.writeHead(201, { 'content-encoding': 'gzip', 'x-kind': 'test' });
      res.end(zipped);
    });
  });
  try {
    const fetchImpl = upstreamFetch({ lookup: loopback, ca: tlsFiles.ca });
    const answer = await fetchImpl({
      method: 'POST',
      url: `https://registry.npmjs.org:${server.port}/-/v1/x?y=1`,
      headers: { accept: 'application/json' },
      body: Buffer.from('payload'),
    });
    const chunks = [];
    for await (const chunk of answer.body) chunks.push(chunk);
    assert.equal(answer.status, 201);
    assert.equal(answer.headers['x-kind'], 'test');
    assert.equal(answer.headers['content-encoding'], 'gzip');
    assert.deepEqual(Buffer.concat(chunks), zipped, 'the body was decoded');
    const get = await fetchImpl({ method: 'GET', url: `https://nodejs.org:${server.port}/dist/`, headers: {}, body: Buffer.alloc(0) });
    get.body.resume();
    assert.deepEqual(server.servernames, ['registry.npmjs.org', 'nodejs.org']);
    assert.deepEqual(seen, [
      { method: 'POST', url: '/-/v1/x?y=1', host: `registry.npmjs.org:${server.port}`, accept: 'application/json', body: 'payload' },
      { method: 'GET', url: '/dist/', host: `nodejs.org:${server.port}`, accept: undefined, body: '' },
    ]);
  } finally {
    await server.close();
  }
});

test('upstreamFetch rejects when the host refuses, when the certificate is not trusted, and when it never answers', async () => {
  const refused = net.createServer();
  await new Promise((resolve) => refused.listen(0, '127.0.0.1', resolve));
  const closedPort = refused.address().port;
  await new Promise((resolve) => refused.close(resolve));
  const request = { method: 'GET', headers: {}, body: Buffer.alloc(0) };
  await assert.rejects(upstreamFetch({ lookup: loopback, ca: tlsFiles.ca })({ ...request, url: `https://nodejs.org:${closedPort}/` }), /ECONNREFUSED/);

  const silent = await tlsServer(() => {});
  try {
    await assert.rejects(
      upstreamFetch({ lookup: loopback })({ ...request, url: `https://nodejs.org:${silent.port}/` }),
      /certificate/,
    );
    await assert.rejects(
      upstreamFetch({ lookup: loopback, ca: tlsFiles.ca, timeout: 100 })({ ...request, url: `https://nodejs.org:${silent.port}/` }),
      /no answer from nodejs\.org:\d+ in 0\.1s/,
    );
  } finally {
    await silent.close();
  }
});

/** The flags main needs, with LOG and CACHE in the scratch directory. */
function flags(mode, extra = []) {
  return [
    '--mode', mode, '--cache', path.join(scratch, `main-cache-${mode}`), '--log', path.join(scratch, `main-${mode}.jsonl`),
    '--cert', path.join(caDir, 'server.pem'), '--key', path.join(caDir, 'server-key.pem'),
    '--allow', 'registry.npmjs.org', '--allow', 'nodejs.org', ...extra,
  ];
}

test('main refuses an unknown flag, a missing or unknown mode, a missing file flag, a port that is not one and a --checked-for that is not one plain name, with exit 2', async () => {
  const cases = [
    [...flags('replay'), '--fast'],
    [...flags('record'), '--checked-for', '../run'],
    [...flags('record'), '--checked-for', '.hidden'],
    [],
    flags('mirror'),
    flags('replay').filter((word, index, all) => word !== '--cache' && all[index - 1] !== '--cache'),
    [...flags('replay'), '--port', 'many'],
    [...flags('replay'), '--port', '70000'],
    [...flags('replay'), 'extra'],
    ['--mode', 'tuf-expiry'],
  ];
  for (const argv of cases) {
    const stderr = sink();
    assert.equal(await main(argv, { stderr, stdout: sink() }), 2, argv.join(' '));
    assert.match(stderr.text, /usage: package-proxy\.mjs/);
  }
  assert.match(USAGE, /--mode record\|record-missing\|replay/);
  assert.match(USAGE, /\[--checked-for RUN\]/);
});

test('main refuses an --upstream-dns that is not an address with exit 2', async () => {
  const stderr = sink();
  assert.equal(await main([...flags('record'), '--upstream-dns', 'dns.example'], { stderr, stdout: sink() }), 2);
  assert.match(stderr.text, /--upstream-dns dns\.example/);
  const both = sink();
  assert.equal(await main([...flags('record'), '--upstream-dns', '1.1.1.1', '--upstream-dns', 'dns.example'], { stderr: both, stdout: sink() }), 2);
  assert.match(both.text, /--upstream-dns 1\.1\.1\.1 dns\.example/);
});

test('main takes more than one --upstream-dns, a second resolver for when the first does not answer', async () => {
  const running = await started([...flags('replay'), '--port', '0', '--upstream-dns', '1.1.1.1', '--upstream-dns', '8.8.8.8:53']);
  running.stop();
  assert.equal(await running.done, 0);
});

test('main exits 1 naming the file when the certificate cannot be read or used', async () => {
  for (const cert of [path.join(scratch, 'missing.pem'), path.join(caDir, 'ca-key.pem')]) {
    const stderr = sink();
    const argv = flags('replay').map((word) => (word.endsWith('server.pem') ? cert : word));
    assert.equal(await main([...argv, '--port', '0'], { stderr, stdout: sink() }), 1, cert);
    assert.match(stderr.text, /package-proxy: /);
  }
});

test('main exits 1 naming the port when it cannot listen', async () => {
  const taken = net.createServer();
  await new Promise((resolve) => taken.listen(0, '0.0.0.0', resolve));
  try {
    const stderr = sink();
    assert.equal(await main([...flags('replay'), '--port', String(taken.address().port)], { stderr, stdout: sink() }), 1);
    assert.match(stderr.text, new RegExp(`could not listen on port ${taken.address().port}`));
  } finally {
    taken.close();
  }
});

test('sweepTemporaries removes the temporary entries older than the limit and leaves fresh ones, entries and what it cannot remove', async () => {
  const dir = mkdtempSync(path.join(scratch, 'sweep-'));
  const now = Date.now();
  const old = new Date(now - TEMPORARY_MAX_AGE_MS - 1000);
  writeFileSync(path.join(dir, 'a.1.tmp'), 'killed');
  utimesSync(path.join(dir, 'a.1.tmp'), old, old);
  writeFileSync(path.join(dir, 'b.2.tmp'), 'being written');
  writeFileSync(path.join(dir, 'c'), 'an entry');
  utimesSync(path.join(dir, 'c'), old, old);
  mkdirSync(path.join(dir, 'd.tmp'));
  utimesSync(path.join(dir, 'd.tmp'), old, old);
  assert.deepEqual(await sweepTemporaries(dir, { now }), ['a.1.tmp']);
  assert.deepEqual(readdirSync(dir).sort(), ['b.2.tmp', 'c', 'd.tmp']);
});

test('main sweeps what a killed recording left in its cache before it starts, saying so on stderr', async () => {
  const cache = path.join(scratch, 'main-cache-sweep');
  mkdirSync(cache, { recursive: true });
  const old = new Date(Date.now() - TEMPORARY_MAX_AGE_MS - 1000);
  writeFileSync(path.join(cache, 'killed.tmp'), 'half');
  utimesSync(path.join(cache, 'killed.tmp'), old, old);
  const stderr = sink();
  const argv = [...flags('record'), '--port', '0'];
  argv[argv.indexOf('--cache') + 1] = cache;
  const running = await started(argv, { stderr });
  running.stop();
  assert.equal(await running.done, 0);
  assert.deepEqual(readdirSync(cache), []);
  assert.equal(stderr.text, 'package-proxy: swept 1 temporary entries a killed recording left\n');
});

/** Run main with FLAGS until it says ready; resolves to `{ port, stop, done }`. */
async function started(argv, io = {}) {
  const stdout = sink();
  let stop;
  const stopped = new Promise((resolve) => { stop = resolve; });
  const done = main(argv, { stdout, stderr: sink(), stopped, ...io });
  await until(() => stdout.text.startsWith('ready'), 'ready');
  return { port: Number(/port=(\d+)/.exec(stdout.text)[1]), line: stdout.text, stop, done };
}

test('main records over TLS through the fetch it is given, logs to its file, and stops cleanly', async () => {
  const remote = upstream({ 'https://registry.npmjs.org/is-number': { headers: { 'content-type': 'application/json' }, body: '{"name":"is-number"}' } });
  const running = await started([...flags('record'), '--port', '0'], { fetchImpl: remote.fetchImpl });
  assert.match(running.line, /mode=record/);
  const answer = await send(running.port, 'registry.npmjs.org', '/is-number', { secure: true });
  const log = path.join(scratch, 'main-record.jsonl');
  await until(() => existsSync(log), 'the log line');
  running.stop();
  assert.equal(await running.done, 0);
  assert.equal(answer.body.toString(), '{"name":"is-number"}');
  assert.deepEqual(lines(log), [
    { service: 'proxy', host: 'registry.npmjs.org', method: 'GET', path: '/is-number', status: 200, outcome: 'recorded', accept: '', key: cacheKey('GET', 'registry.npmjs.org', '/is-number') },
  ]);
  assert.equal(readdirSync(path.join(scratch, 'main-cache-record')).length, 1);
});

test('main takes --mode record-missing', async () => {
  const running = await started([...flags('record-missing'), '--port', '0'], { fetchImpl: upstream().fetchImpl });
  running.stop();
  assert.equal(await running.done, 0);
  assert.match(running.line, /mode=record-missing/);
});

test('main marks what a run fetched under the cache, in .checked/<--checked-for>', async () => {
  const cache = mkdtempSync(path.join(scratch, 'main-checked-'));
  const remote = upstream({ 'https://registry.npmjs.org/is-number': { body: '{}' } });
  const argv = [...flags('record'), '--port', '0', '--checked-for', '20261208T125014Z'];
  argv[argv.indexOf('--cache') + 1] = cache;
  const running = await started(argv, { fetchImpl: remote.fetchImpl });
  await send(running.port, 'registry.npmjs.org', '/is-number', { secure: true });
  await until(() => existsSync(path.join(cache, '.checked', '20261208T125014Z', cacheKey('GET', 'registry.npmjs.org', '/is-number'))), 'the mark');
  running.stop();
  assert.equal(await running.done, 0);
});

test('main replays from its cache directory, creating it when it is missing', async () => {
  const running = await started([...flags('replay'), '--port', '0']);
  const answer = await send(running.port, 'nodejs.org', '/dist/index.json', { secure: true });
  running.stop();
  assert.equal(await running.done, 0);
  assert.equal(answer.status, 599);
  assert.equal(answer.body.toString(), MISS('GET', 'nodejs.org/dist/index.json'));
  assert.deepEqual(readdirSync(path.join(scratch, 'main-cache-replay')), []);
});

test('main keeps a missed body under --missed-bodies, keyed without the --snapshot-commit', async () => {
  const run = mkdtempSync(path.join(scratch, 'main-missed-'));
  const argv = [...flags('replay'), '--allow', 'api.osv.dev', '--port', '0', '--missed-bodies', path.join(run, 'missed-bodies'), '--snapshot-commit', SNAPSHOT_A];
  const running = await started(argv);
  const answer = await send(running.port, 'api.osv.dev', '/v1/querybatch', { method: 'POST', body: JSON.stringify({ queries: [tooling(SNAPSHOT_A)] }), secure: true });
  running.stop();
  assert.equal(await running.done, 0);
  assert.equal(answer.status, 599);
  const kept = '{"queries":[{"commit":"snapshot"}]}';
  assert.deepEqual(readdirSync(path.join(run, 'missed-bodies')), [`${sha(kept)}.json`], 'kept as keyed, without the snapshot commit');
});

test('run as a program, it says ready, answers a miss, and exits 0 on SIGTERM', async () => {
  const log = path.join(scratch, 'program.jsonl');
  const argv = flags('replay').map((word) => (word.endsWith('main-replay.jsonl') ? log : word));
  const child = spawn(process.execPath, [SCRIPT, ...argv, '--port', '0'], { stdio: ['ignore', 'pipe', 'inherit'] });
  let out = '';
  child.stdout.on('data', (chunk) => { out += chunk; });
  const exited = new Promise((resolve) => child.on('exit', (code) => resolve(code)));
  await until(() => out.startsWith('ready'), 'the program to say ready');
  const answer = await send(Number(/port=(\d+)/.exec(out)[1]), 'registry.npmjs.org', '/is-number', { secure: true });
  child.kill('SIGTERM');
  assert.equal(await exited, 0);
  assert.equal(answer.status, 599);
  assert.equal(lines(log)[0].outcome, 'missed');
});

/** A cache entry for GET HOST/timestamp.json (sigstore's TUF repository by default) under ACCEPT, with STATUS and BODY. */
function tufEntry(dir, accept, status, body, host = 'tuf-repo-cdn.sigstore.dev') {
  const file = path.join(dir, cacheKey('GET', host, '/timestamp.json', accept));
  writeFileSync(file, `${JSON.stringify({ status, headers: {} })}\n${body}`);
}

// mise verifies a GitHub artifact attestation against GitHub's own TUF
// repository, tuf-repo.github.com, whose timestamp expires as sigstore's does.
test('recordedTufExpiry reads GitHub\'s TUF timestamp too, the earliest of both repositories', async () => {
  const dir = cacheDir();
  tufEntry(dir, '', 200, JSON.stringify({ signed: { expires: '2026-12-20T00:00:00Z' } }), 'tuf-repo.github.com');
  assert.equal(await recordedTufExpiry(dir), '2026-12-20T00:00:00Z');
  tufEntry(dir, '*/*', 200, JSON.stringify({ signed: { expires: '2026-12-24T00:00:00Z' } }));
  assert.equal(await recordedTufExpiry(dir), '2026-12-20T00:00:00Z');
  tufEntry(dir, '*/*', 200, JSON.stringify({ signed: { expires: '2026-12-18T00:00:00Z' } }), 'tuf-repo.github.com');
  assert.equal(await recordedTufExpiry(dir), '2026-12-18T00:00:00Z');
});

test('recordedTufExpiry reads the recorded timestamp.json signed.expires, the earliest of its Accepts, null without one', async () => {
  const dir = cacheDir();
  assert.equal(await recordedTufExpiry(dir), null);
  tufEntry(dir, '*/*', 200, JSON.stringify({ signed: { expires: '2026-12-08T01:33:08Z' } }));
  assert.equal(await recordedTufExpiry(dir), '2026-12-08T01:33:08Z');
  tufEntry(dir, '', 200, JSON.stringify({ signed: { expires: '2026-12-02T00:00:00Z' } }));
  assert.equal(await recordedTufExpiry(dir), '2026-12-02T00:00:00Z');
  tufEntry(dir, '', 200, JSON.stringify({ signed: { expires: '2027-01-01T00:00:00Z' } }));
  assert.equal(await recordedTufExpiry(dir), '2026-12-08T01:33:08Z');
});

test('recordedTufExpiry skips an entry that is not a 200, not JSON, or has no expires string', async () => {
  for (const [status, body] of [[404, '{"signed":{"expires":"2026-12-08T01:33:08Z"}}'], [200, 'not json'], [200, '{"signed":{"expires":7}}'], [200, '{}']]) {
    const dir = cacheDir();
    tufEntry(dir, '*/*', status, body);
    assert.equal(await recordedTufExpiry(dir), null, body);
  }
});

test('main --mode tuf-expiry prints the recorded expiry, or an empty line, and exits 0 without serving', async () => {
  const dir = cacheDir();
  let stdout = sink();
  assert.equal(await main(['--mode', 'tuf-expiry', '--cache', dir], { stdout, stderr: sink() }), 0);
  assert.equal(stdout.text, '\n');
  tufEntry(dir, '*/*', 200, JSON.stringify({ signed: { expires: '2026-12-08T01:33:08Z' } }));
  stdout = sink();
  assert.equal(await main(['--mode', 'tuf-expiry', '--cache', dir], { stdout, stderr: sink() }), 0);
  assert.equal(stdout.text, '2026-12-08T01:33:08Z\n');
});

test('the proxy listens for SIGTERM before it says ready, so a stop sent the moment it is ready ends it with 0', { timeout: 10_000 }, async () => {
  const signals = new EventEmitter();
  let listening = -1;
  const stdout = {
    write(text) {
      if (!text.startsWith('ready')) return;
      listening = signals.listenerCount('SIGTERM');
      signals.emit('SIGTERM');
    },
  };
  assert.equal(await main([...flags('replay').map((word) => (word.endsWith('main-replay.jsonl') ? path.join(scratch, 'ordered.jsonl') : word)), '--port', '0'], { stdout, stderr: sink(), signals }), 0);
  assert.equal(listening, 1, 'the SIGTERM listener was in place when ready went out');
});
