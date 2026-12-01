#!/usr/bin/env node
import { createHash, randomUUID } from 'node:crypto';
import { Resolver } from 'node:dns/promises';
import { appendFileSync, createReadStream, createWriteStream, mkdirSync, readFileSync } from 'node:fs';
import { open, readFile, rename, rm } from 'node:fs/promises';
import https from 'node:https';
import path from 'node:path';
import { pipeline } from 'node:stream';
import { buffer } from 'node:stream/consumers';
import { finished } from 'node:stream/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';

export const USAGE =
  'usage: package-proxy.mjs --mode record|replay --cache DIR --log FILE --cert FILE --key FILE [--allow HOST]... [--port N] [--upstream-dns ADDRESS]...\n' +
  '       package-proxy.mjs --mode tuf-expiry --cache DIR';

/** How many redirects one request may follow before it is an upstream error. */
export const MAX_REDIRECTS = 10;

/** How long an upstream connection may stay silent before it is given up. */
const UPSTREAM_TIMEOUT_MS = 60_000;

/** The most a cache entry's first line, its status and headers, may take. */
const MOST_META_BYTES = 64 * 1024;

const REDIRECTS = new Set([301, 302, 303, 307, 308]);

/**
 * How long to wait before each further try of an upstream that failed in a
 * way that passes (RETRIED_CODES, RETRIED_STATUSES): three more tries over
 * about seven seconds, then the failure is the answer. In record mode every
 * cell's proxy asks upstream at once, and one public resolver or registry edge
 * that drops a burst of them must not fail a scenario.
 */
export const RETRY_DELAYS_MS = [500, 1500, 5000];

/**
 * Errors that come before a request reached upstream at all, so any method may
 * be tried again: a lookup that timed out or found no server to answer it, and
 * a connection refused.
 */
const RETRIED_BEFORE_SENDING = new Set(['ETIMEOUT', 'EAI_AGAIN', 'ESERVFAIL', 'ECONNREFUSED']);

/** Errors after a request may have reached upstream: tried again for a GET or a HEAD alone. */
const RETRIED_IF_SAFE = new Set(['ECONNRESET', 'ETIMEDOUT', 'EPIPE']);

/** Upstream answers that say "not now": tried again for a GET or a HEAD alone. */
const RETRIED_STATUSES = new Set([502, 503, 504]);

/** How long an upstream lookup's addresses are reused before the resolver is asked again. */
export const LOOKUP_TTL_MS = 5 * 60_000;

/**
 * The paths a host on the allow list is answered for, when not all of them,
 * each with what they are: github.com only for its release downloads, which
 * the fake GitHub forwards here (scripts/integration/fake-github.mjs), any
 * other github.com path being the fake GitHub's to answer, never a
 * recording's; and storage.googleapis.com only for Chrome for Testing, where
 * puppeteer downloads the chrome-headless-shell mermaid-cli renders with, not
 * for every bucket on Google's storage.
 */
export const ALLOWED_PATHS = new Map([
  ['github.com', { paths: /^\/[^/]+\/[^/]+\/releases\/download\//, what: 'release downloads' }],
  ['storage.googleapis.com', { paths: /^\/chrome-for-testing-public\//, what: 'Chrome for Testing downloads' }],
]);

/** Whether ALLOWED, the hosts on the allow list, holds HOST, and ALLOWED_PATHS lets TARGET through. */
function allowedRequest(allowed, host, target) {
  return allowed.has(host) && (ALLOWED_PATHS.get(host)?.paths.test(target) ?? true);
}

/**
 * Whether TARGET, a request's path and query, is already the form a URL gives
 * it. The allow check reads the target as it came, while the upstream fetch
 * goes to the URL it makes, so a target the URL would rewrite (a dot segment,
 * plain or `%2e`, or a backslash) could pass the check and fetch another path:
 * `/a/b/releases/download/../../../evil/x` is `https://github.com/a/evil/x`.
 */
function normalTarget(target) {
  const url = URL.parse(target, 'https://h');
  return url !== null && `${url.pathname}${url.search}` === target;
}

/** A `.` or `..` segment, plain or with its dots as `%2e`, in a path. */
const DOT_SEGMENT = /(?:^|[/\\])(?:\.|%2e){1,2}(?=[/\\]|$)/i;

/** Whether the path of LOCATION, a redirect's Location as sent, has a dot segment; its query and fragment are not looked at. */
function dotSegments(location) {
  return DOT_SEGMENT.test(location.split(/[?#]/, 1)[0]);
}

const HOP_BY_HOP = ['connection', 'keep-alive', 'proxy-connection', 'transfer-encoding', 'upgrade', 'te', 'trailer'];

/** Response headers a recording drops: the hop-by-hop ones and those that differ on every answer. */
const DROPPED_RESPONSE = new Set([...HOP_BY_HOP, 'proxy-authenticate', 'date', 'set-cookie']);

/**
 * Request headers never sent upstream: the hop-by-hop ones, the length (the
 * forwarded body sets its own), and those that would make the answer depend on
 * what this client already had: a conditional or partial request would store
 * a 304 or a 206 under a key every client shares.
 */
const DROPPED_REQUEST = new Set([
  ...HOP_BY_HOP, 'host', 'content-length', 'proxy-authorization', 'accept-encoding', 'range',
  'if-none-match', 'if-modified-since', 'if-match', 'if-unmodified-since', 'if-range',
]);

/** Does nothing; a stream callback or error listener whose outcome is handled elsewhere. */
function ignore() {}

/** Methods whose request carries no body to key on: their answer is the URL's and the Accept's alone. */
const BODILESS = new Set(['GET', 'HEAD']);

/**
 * The cache key of a request: sha256 of `METHOD HOSTPATH`, the path with its
 * query string, then a newline and ACCEPT, the request's normal Accept. One
 * URL can have several answers by Accept (`Vary: Accept`): registry.npmjs.org
 * serves npm, npx and corepack the abbreviated install-v1 document, and pnpm
 * the full one with each version's `time`, which minimumReleaseAge needs.
 * For a method with a body (any but GET and HEAD) a newline and the sha256 of
 * BODY follow, an absent body counting as empty: one URL answers each body on
 * its own (osv-scanner's POST /v1/querybatch asks about other packages each
 * time). A GET or a HEAD key is the same as before bodies were keyed, so the
 * recordings made then still replay.
 */
export function cacheKey(method, host, target, accept = '', body = Buffer.alloc(0)) {
  const bodyPart = BODILESS.has(method) ? '' : `\n${createHash('sha256').update(body).digest('hex')}`;
  return createHash('sha256').update(`${method} ${host}${target}\n${accept}${bodyPart}`).digest('hex');
}

/**
 * An Accept header as the cache key holds it: lower case, without the
 * whitespace around `,` and `;` or at either end, so one Accept spelled two
 * ways is one entry; empty when there is none.
 */
export function normalAccept(header = '') {
  return header.toLowerCase().replace(/\s*([,;])\s*/g, '$1').trim();
}

/** HEADERS without the names in DROPPED. */
function without(headers, dropped) {
  return Object.fromEntries(Object.entries(headers).filter(([name]) => !dropped.has(name.toLowerCase())));
}

/** The host a Host header names, without its port, in lower case; empty when there is none. */
function hostOf(header = '') {
  return header.replace(/:\d+$/, '').toLowerCase();
}

/** Answer RES with STATUS and the text BODY. */
function reply(res, status, body) {
  res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8', 'content-length': Buffer.byteLength(body) });
  res.end(body);
}

/**
 * The cache entry in FILE: `{ meta, offset, size }`, meta being the JSON first
 * line (`{ status, headers }` and where the answer came from), offset where
 * the body starts and size the body's length; null for an entry that is
 * missing or cannot be read as one, which a replay counts as a miss.
 */
async function readEntry(file) {
  let handle;
  let entry = null;
  try {
    handle = await open(file);
    const head = Buffer.alloc(MOST_META_BYTES);
    const { bytesRead } = await handle.read(head, 0, head.length, 0);
    const end = head.subarray(0, bytesRead).indexOf(0x0a);
    if (end >= 0) {
      const meta = JSON.parse(head.toString('utf8', 0, end));
      const { size } = await handle.stat();
      entry = { meta, offset: end + 1, size: size - end - 1 };
    }
  } catch {
    // Missing, a directory, or not JSON: a miss all the same.
  }
  await handle?.close();
  return entry;
}

/**
 * The `signed.expires` of sigstore's TUF timestamp.json as recorded in
 * CACHEDIR, the earliest when it is recorded under more than one Accept
 * (sigstore-js asks with `*\/*`); null when none is recorded or readable.
 * tuf-js refuses an expired timestamp against the real clock on every
 * refresh, so a replay past this date fails every job that runs mise's Setup.
 */
export async function recordedTufExpiry(cacheDir) {
  let earliest = null;
  for (const accept of ['*/*', '']) {
    const file = path.join(cacheDir, cacheKey('GET', 'tuf-repo-cdn.sigstore.dev', '/timestamp.json', accept));
    const entry = await readEntry(file);
    if (entry?.meta.status !== 200) continue;
    let expires;
    try {
      expires = JSON.parse((await readFile(file)).subarray(entry.offset).toString('utf8')).signed.expires;
    } catch {
      continue;
    }
    if (typeof expires === 'string' && (earliest === null || expires < earliest)) earliest = expires;
  }
  return earliest;
}

/**
 * The request handler of the package proxy.
 *
 * - ALLOW: the hosts it answers for, each on the paths ALLOWED_PATHS gives
 *   it (all of them, for a host it does not name); any other host or path,
 *   asked directly or reached by a redirect, gets 403 and is logged `denied`.
 *   So does, for every host, a target with dot segments (plain or `%2e`) or
 *   anything else a URL would rewrite, and a redirect whose Location's path
 *   carries a dot segment: what is checked is always what is fetched.
 * - Each answer is kept under `cacheKey`: the method, the host, the path with
 *   its query string, the request's Accept (`normalAccept`) and, for a method
 *   with a body, the body, which is read whole before the key is made.
 * - MODE `replay`: answers from CACHEDIR only, the status, headers and body as
 *   recorded; a request never recorded gets 599, logged `missed`.
 * - MODE `record`: asks upstream through FETCHIMPL every time, follows
 *   redirects to allowed hosts, and streams the final answer to the client and
 *   into CACHEDIR at once (a temporary file renamed into place, so two
 *   recordings of one key leave one whole entry). An answer below 500 is
 *   stored and logged `recorded`; a 5xx is passed through and not stored, and
 *   it, an upstream that cannot be reached (502) or an answer cut short is
 *   logged `upstream-error`, with a `reason` where there is one.
 * - A transient upstream failure (a lookup timeout, a refused or reset
 *   connection, a 502, 503 or 504) is tried again after each of RETRYDELAYS
 *   milliseconds (`fetchWithRetries`); only the last failure is answered and
 *   logged, its reason saying how many tries it took.
 * - LOG gets one entry per request: `{ service: 'proxy', host, method, path,
 *   status, outcome }`.
 * - FETCHIMPL is `({ method, url, headers, body }) -> Promise<{ status,
 *   headers, body }>`, body a Buffer going up and a readable stream of the
 *   bytes as they came over the wire coming back; it follows no redirect.
 *   `upstreamFetch` is the real one.
 */
export function createPackageProxy({ allow, mode, cacheDir, log, fetchImpl, retryDelays = RETRY_DELAYS_MS }) {
  const allowed = new Set(allow.map((host) => host.toLowerCase()));
  const answered = [...allowed].map((host) => (ALLOWED_PATHS.has(host) ? `${host} (${ALLOWED_PATHS.get(host).what} alone)` : host)).join(', ');

  return (req, res) => {
    const host = hostOf(req.headers.host);
    const note = (status, outcome, where = { host, target: req.url }, extra = {}) => {
      log({ service: 'proxy', host: where.host, method: req.method, path: where.target, status, outcome, ...extra });
    };
    if (!normalTarget(req.url)) {
      reply(res, 403, `not allowed: ${host}${req.url} - a request path with dot segments, or one a URL would rewrite, is never forwarded`);
      note(403, 'denied');
      return;
    }
    if (!allowedRequest(allowed, host, req.url)) {
      reply(res, 403, `not allowed: ${host}${req.url} - the package proxy answers for ${answered}`);
      note(403, 'denied');
      return;
    }
    answer(req, res, { host, note, mode, cacheDir, allowed, fetchImpl, retryDelays });
  };
}

/**
 * Read REQ's body whole, make its cache key, and answer it from the cache in
 * MODE `replay` or from upstream in MODE `record`. A request whose body breaks
 * off before its end gets no answer: its client is gone.
 */
async function answer(req, res, { host, note, mode, cacheDir, allowed, fetchImpl, retryDelays }) {
  let body;
  try {
    body = await buffer(req);
  } catch {
    return;
  }
  const file = path.join(cacheDir, cacheKey(req.method, host, req.url, normalAccept(req.headers.accept), body));
  if (mode === 'replay') {
    await replay(req, res, { host, file, note });
    return;
  }
  await record(req, res, { host, file, note, allowed, fetchImpl, retryDelays, body });
}

/**
 * Answer REQ from the entry in FILE, or with 599 when there is none. A HEAD
 * with no entry of its own is answered from the GET of the same URL and
 * Accept, headers only: a client whose cache was cold when it was recorded
 * GETs what it later, warm, only HEADs (pnpm with a restored store).
 */
async function replay(req, res, { host, file, note }) {
  let entry = await readEntry(file);
  let fromGet = false;
  if (!entry && req.method === 'HEAD') {
    entry = await readEntry(path.join(path.dirname(file), cacheKey('GET', host, req.url, normalAccept(req.headers.accept))));
    fromGet = entry !== null;
  }
  if (!entry) {
    reply(res, 599, `not recorded: ${req.method} ${host}${req.url} - run make test-integration ARGS=--record`);
    note(599, 'missed');
    return;
  }
  const headers = { ...entry.meta.headers };
  if (req.method !== 'HEAD' || fromGet) headers['content-length'] = String(entry.size);
  res.writeHead(entry.meta.status, headers);
  note(entry.meta.status, 'replayed');
  if (req.method === 'HEAD') res.end();
  else pipeline(createReadStream(file, { start: entry.offset }), res, ignore);
}

/** Ask upstream for REQ, following redirects to allowed hosts, and answer with what comes back. */
async function record(req, res, { host, file, note, allowed, fetchImpl, retryDelays, body }) {
  const first = `https://${host}${req.url}`;
  const headers = { ...without(req.headers, DROPPED_REQUEST), 'accept-encoding': 'identity' };
  const upstreamError = (reason) => {
    reply(res, 502, `upstream error: ${reason}`);
    note(502, 'upstream-error', undefined, { reason });
  };
  let method = req.method;
  let url = first;
  for (let hops = 0; hops <= MAX_REDIRECTS; hops += 1) {
    let answer;
    try {
      answer = await fetchWithRetries(fetchImpl, { method, url, headers, body }, retryDelays);
    } catch (error) {
      upstreamError(`${url}: ${error.message}${error.tries > 1 ? ` (after ${error.tries} tries)` : ''}`);
      return;
    }
    const location = REDIRECTS.has(answer.status) ? answer.headers.location : undefined;
    if (!location) {
      await keep(req, res, { answer, file, note, first, url });
      return;
    }
    answer.body.resume();
    if (dotSegments(location)) {
      reply(res, 403, `not allowed: a redirect from ${url} to a location with dot segments, ${location}`);
      note(403, 'denied');
      return;
    }
    const next = URL.parse(location, url);
    if (!next) {
      upstreamError(`${url} redirects to ${location}, which is not a URL`);
      return;
    }
    const target = `${next.pathname}${next.search}`;
    if (!allowedRequest(allowed, next.hostname, target)) {
      reply(res, 403, `not allowed: ${next.hostname}${target} (a redirect from ${url})`);
      note(403, 'denied', { host: next.hostname, target });
      return;
    }
    if (answer.status === 303) {
      method = 'GET';
      body = Buffer.alloc(0);
    }
    url = next.href;
  }
  upstreamError(`more than ${MAX_REDIRECTS} redirects from ${first}`);
}

/**
 * FETCHIMPL's answer to REQUEST, asked again after each of DELAYS milliseconds
 * while it fails in a way that passes: an error in RETRIED_BEFORE_SENDING for
 * any method, and for a GET or a HEAD, which asking twice cannot change, an
 * error in RETRIED_IF_SAFE or an answer in RETRIED_STATUSES (whose body is
 * drained before the next try). The last failure is what it resolves to, or
 * rejects with, an error carrying `tries`.
 */
export async function fetchWithRetries(fetchImpl, request, delays) {
  const safe = request.method === 'GET' || request.method === 'HEAD';
  for (let attempt = 0; attempt < delays.length; attempt += 1) {
    try {
      const answer = await fetchImpl(request);
      if (!safe || !RETRIED_STATUSES.has(answer.status)) return answer;
      answer.body.resume();
    } catch (error) {
      const passing = RETRIED_BEFORE_SENDING.has(error.code) || (safe && RETRIED_IF_SAFE.has(error.code));
      if (!passing) throw Object.assign(error, { tries: attempt + 1 });
    }
    await sleep(delays[attempt]);
  }
  try {
    return await fetchImpl(request);
  } catch (error) {
    throw Object.assign(error, { tries: delays.length + 1 });
  }
}

/**
 * Pass ANSWER on to RES. Below 500 it is also written to a temporary file
 * beside FILE, as its meta line and then the body as it came, and renamed onto
 * FILE once whole, then logged; a 5xx is passed through only.
 */
async function keep(req, res, { answer, file, note, first, url }) {
  const headers = without(answer.headers, DROPPED_RESPONSE);
  res.writeHead(answer.status, headers);
  if (answer.status >= 500) {
    pipeline(answer.body, res, ignore);
    note(answer.status, 'upstream-error', undefined, { from: url });
    return;
  }
  const temporary = `${file}.${randomUUID()}.tmp`;
  const out = createWriteStream(temporary);
  out.write(`${JSON.stringify({ status: answer.status, headers, request: `${req.method} ${first}`, from: url })}\n`);
  answer.body.pipe(out);
  answer.body.pipe(res);
  try {
    await Promise.all([finished(answer.body), finished(out)]);
    await rename(temporary, file);
    note(answer.status, 'recorded');
  } catch (error) {
    out.destroy();
    res.destroy();
    await rm(temporary, { force: true });
    note(answer.status, 'upstream-error', undefined, { reason: error.message });
  }
}

/**
 * A `lookup` for node's connections that asks RESOLVER (anything with
 * `resolve4`, such as a `node:dns/promises` Resolver) instead of the system
 * resolver: inside a run, the system resolver is Docker's, which answers the
 * proxy's own aliases with the proxy itself.
 *
 * Each host is asked once per TTL milliseconds (NOW reads the clock): lookups
 * of a host already being asked wait for that answer, and later ones reuse it.
 * A recording asks one registry thousands of times, from every cell at once,
 * and asking the public resolver each time once timed out 249 requests. A
 * failed lookup is not kept, so the next one asks again.
 */
export function resolverLookup(resolver, { ttl = LOOKUP_TTL_MS, now = Date.now } = {}) {
  const known = new Map();
  const addressesOf = (hostname) => {
    const kept = known.get(hostname);
    if (kept && kept.expires > now()) return kept.addresses;
    const entry = { expires: now() + ttl, addresses: resolver.resolve4(hostname) };
    known.set(hostname, entry);
    entry.addresses.catch(() => {
      if (known.get(hostname) === entry) known.delete(hostname);
    });
    return entry.addresses;
  };
  return (hostname, options, callback) => {
    addressesOf(hostname).then(
      (addresses) => {
        if (options.all) callback(null, addresses.map((address) => ({ address, family: 4 })));
        else callback(null, addresses[0], 4);
      },
      (error) => callback(error),
    );
  };
}

/**
 * The real upstream for createPackageProxy: one HTTPS request with node:https,
 * which neither follows redirects nor decodes the body. LOOKUP resolves the
 * host, the TLS server name is the host itself, CA replaces the trusted
 * authorities when given (the tests' own), and a connection silent for
 * TIMEOUT milliseconds is given up.
 */
export function upstreamFetch({ lookup, ca, timeout = UPSTREAM_TIMEOUT_MS }) {
  return ({ method, url, headers, body }) => new Promise((resolve, reject) => {
    const target = new URL(url);
    const request = https.request(target, { method, headers, lookup, ca, servername: target.hostname, timeout }, (response) => {
      resolve({ status: response.statusCode, headers: response.headers, body: response });
    });
    request.on('timeout', () => request.destroy(new Error(`no answer from ${target.host} in ${timeout / 1000}s`)));
    request.on('error', reject);
    if (body.length > 0) request.write(body);
    request.end();
  });
}

/** A promise that resolves on the first SIGTERM or SIGINT. */
function whenSignalled() {
  return new Promise((resolve) => {
    process.once('SIGTERM', resolve);
    process.once('SIGINT', resolve);
  });
}

/** A port number from the command line, or null for one that is not. */
function port(value) {
  const number = /^\d+$/.test(value) ? Number(value) : -1;
  return number >= 0 && number <= 65535 ? number : null;
}

/**
 * The whole program, resolving to its exit code once it stops. Its streams,
 * the log writer, the upstream and the stop signal arrive through the second
 * argument, so the tests reach every path in-process.
 */
export async function main(
  argv,
  { stdout = process.stdout, stderr = process.stderr, append = appendFileSync, fetchImpl, stopped } = {},
) {
  let values;
  try {
    ({ values } = parseArgs({
      args: argv,
      options: {
        allow: { type: 'string', multiple: true, default: [] },
        mode: { type: 'string' },
        cache: { type: 'string' },
        log: { type: 'string' },
        cert: { type: 'string' },
        key: { type: 'string' },
        port: { type: 'string', default: '443' },
        'upstream-dns': { type: 'string', multiple: true, default: ['1.1.1.1', '8.8.8.8'] },
      },
    }));
  } catch (error) {
    stderr.write(`${error.message}\n${USAGE}\n`);
    return 2;
  }
  if (values.mode === 'tuf-expiry' && values.cache) {
    stdout.write(`${(await recordedTufExpiry(values.cache)) ?? ''}\n`);
    return 0;
  }
  const listenPort = port(values.port);
  const complete = values.cache && values.log && values.cert && values.key;
  if (!['record', 'replay'].includes(values.mode) || !complete || listenPort === null) {
    stderr.write(`${USAGE}\n`);
    return 2;
  }
  const resolver = new Resolver({ timeout: 5000, tries: 2 });
  try {
    resolver.setServers(values['upstream-dns']);
  } catch (error) {
    stderr.write(`package-proxy: --upstream-dns ${values['upstream-dns'].join(' ')}: ${error.message}\n${USAGE}\n`);
    return 2;
  }
  const file = values.log;
  let server;
  try {
    mkdirSync(values.cache, { recursive: true });
    const handler = createPackageProxy({
      allow: values.allow,
      mode: values.mode,
      cacheDir: values.cache,
      log: (entry) => append(file, `${JSON.stringify(entry)}\n`),
      fetchImpl: fetchImpl ?? upstreamFetch({ lookup: resolverLookup(resolver) }),
    });
    server = https.createServer({ cert: readFileSync(values.cert), key: readFileSync(values.key) }, handler);
  } catch (error) {
    stderr.write(`package-proxy: ${error.message}\n`);
    return 1;
  }
  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(listenPort, '0.0.0.0', resolve);
    });
  } catch (error) {
    stderr.write(`package-proxy: could not listen on port ${listenPort}: ${error.message}\n`);
    return 1;
  }
  stdout.write(`ready port=${server.address().port} mode=${values.mode} hosts=${values.allow.length}\n`);
  await (stopped ?? whenSignalled());
  await new Promise((resolve) => {
    server.close(() => resolve());
    server.closeAllConnections();
  });
  return 0;
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2));
