#!/usr/bin/env node
import { createHash, randomUUID } from 'node:crypto';
import { Resolver } from 'node:dns/promises';
import { appendFileSync, createWriteStream, mkdirSync, readFileSync } from 'node:fs';
import { mkdir, open, readFile, readdir, rename, rm, stat, utimes, writeFile } from 'node:fs/promises';
import https from 'node:https';
import path from 'node:path';
import { pipeline } from 'node:stream';
import { buffer } from 'node:stream/consumers';
import { finished } from 'node:stream/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { gunzipSync } from 'node:zlib';

export const USAGE =
  'usage: package-proxy.mjs --mode record|record-missing|replay --cache DIR --log FILE --cert FILE --key FILE [--allow HOST]... [--port N] [--upstream-dns ADDRESS]... [--missed-bodies DIR] [--snapshot-commit SHA] [--checked-for RUN]\n' +
  '       package-proxy.mjs --mode tuf-expiry --cache DIR';

/** How many redirects one request may follow before it is an upstream error. */
export const MAX_REDIRECTS = 10;

/** How long an upstream connection may stay silent before it is given up. */
const UPSTREAM_TIMEOUT_MS = 60_000;

/** The most a cache entry's first line, its status and headers, may take. */
const MOST_META_BYTES = 64 * 1024;

const REDIRECTS = new Set([301, 302, 303, 307, 308]);

/**
 * Whether an answer with STATUS is stored: a 2xx or a 3xx, and the 404 and 410
 * that say a thing is not there. Any other 4xx (a 401, 403, 408 or 429 above
 * all) says something about the credentials or the moment, not the URL, and
 * stored it would be replayed to every later run as if it were the answer.
 */
export function storedStatus(status) {
  return (status >= 200 && status < 400) || status === 404 || status === 410;
}

/** Request headers that carry the client's credentials: never sent on to another host a redirect names. */
const CREDENTIALS = new Set(['authorization', 'cookie']);

/**
 * How old a temporary entry (`*.tmp`) must be before a starting proxy removes
 * it: one a recording killed mid-write leaves behind. A recording writing one
 * now (every cell's proxy shares the cache) touches it as bytes arrive and
 * gives up on an upstream silent for UPSTREAM_TIMEOUT_MS, so it is never this old.
 */
export const TEMPORARY_MAX_AGE_MS = 10 * 60_000;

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

/** A `.` or `..` segment, plain or with its dots as `%2e`, in a path. */
const DOT_SEGMENT = /(?:^|[/\\])(?:\.|%2e){1,2}(?=[/\\]|$)/i;

/** A `%` that is not followed by two hexadecimal digits: an escape that decodes to nothing. */
const MALFORMED_ESCAPE = /%(?![0-9A-Fa-f]{2})/;

/** A slash or a backslash, percent-encoded. */
const ENCODED_SEPARATOR = /%2f|%5c/i;

/**
 * Whether TARGET, a request's path and query as HOST was asked for it, is
 * already the form a URL gives it, and names one path whoever decodes it.
 *
 * - The allow check reads the target as it came, while the upstream fetch
 *   goes to the URL it makes, so a target the URL would rewrite (a dot
 *   segment, plain or `%2e`, a backslash, or a character it escapes, such as
 *   a raw space or a byte outside ASCII) could pass the check and fetch
 *   another path: `/a/b/releases/download/../../../evil/x` is
 *   `https://github.com/a/evil/x`. Percent-encoding the URL keeps as it is
 *   passes: npm's scoped `/@scope%2fname`, an escaped space `%20`, escaped
 *   UTF-8 `caf%C3%A9`.
 * - A malformed escape (`%zz`, a trailing `%`) is refused: the URL keeps it,
 *   but every server decodes it its own way.
 * - An encoded slash or backslash is a path separator to a server that
 *   decodes it before it routes, so the path must hold no dot segment with
 *   them decoded (`/x/%2e%2e%2fevil`), and on a host ALLOWED_PATHS limits,
 *   where the allow check counts the slashes, none at all.
 * - A target in absolute form (`https://other.host/x`, `//other.host/x`) or
 *   `*` is never the path a URL gives it, so it is refused here, before the
 *   allow list, which reads the Host header alone.
 */
function normalTarget(target, host) {
  const url = URL.parse(target, 'https://h');
  if (url === null || `${url.pathname}${url.search}` !== target || MALFORMED_ESCAPE.test(target)) return false;
  if (ALLOWED_PATHS.has(host) && ENCODED_SEPARATOR.test(url.pathname)) return false;
  return !DOT_SEGMENT.test(url.pathname.split(ENCODED_SEPARATOR).join('/'));
}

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

/**
 * The outcomes whose log line names the cache key's parts, the request's
 * normal Accept and the key itself: a replay `missed` beside the `recorded`
 * (or `recorded-earlier`) line of the same method and path says whether the
 * two differ by Accept or by something the log does not show.
 */
const KEYED_OUTCOMES = new Set(['recorded', 'recorded-earlier', 'revalidated', 'missed']);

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
 * time). BODY is the request's body as `canonicalBody` keys it. A GET or a HEAD key is the same as before bodies were keyed, so the
 * recordings made then still replay.
 */
export function cacheKey(method, host, target, accept = '', body = Buffer.alloc(0)) {
  const bodyPart = BODILESS.has(method) ? '' : `\n${sha256(body)}`;
  return createHash('sha256').update(`${method} ${host}${target}\n${accept}${bodyPart}`).digest('hex');
}

/** The sha256 of BUFFER, in hex. */
function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

/**
 * VALUE as JSON with every object's keys in sorted order, so one value
 * serialised in two key orders is one string. Arrays keep their order.
 */
export function canonicalJson(value) {
  return JSON.stringify(value, (_, inner) =>
    inner && typeof inner === 'object' && !Array.isArray(inner)
      ? Object.fromEntries(Object.keys(inner).sort().map((name) => [name, inner[name]]))
      : inner,
  );
}

/** -1, 0 or 1 as A sorts before, with or after B, by code unit. */
const byCodeUnit = (a, b) => (a > b) - (a < b);

/**
 * The POST endpoints whose JSON body has arrays in an order that carries no
 * meaning, and a client that sends them in a different order each run.
 *
 * - `sets`: registry.npmjs.org's bulk advisory endpoint. The body maps each
 *   package name to the versions installed, and the answer maps each name to
 *   its advisories, whatever the versions' order: npm's own client builds each
 *   list from a Set (`prepareBulkData` in @npmcli/arborist's
 *   lib/audit-report.js, `payload[name] = [...set]`). pnpm sends the same
 *   body, from a hash map, so in another order each run.
 * - `positional`: osv.dev's batch query. Its answer is positional, the
 *   `results` "in the same order as the queries" (osv.dev's API documentation,
 *   POST /v1/querybatch), so the queries are sorted for the key and for the
 *   request upstream, and the stored answer, in that sorted order, is put
 *   back in the order the client asked in (`inLiveOrder`). osv-scanner builds
 *   the queries from Go maps, whose order changes from run to run. The query
 *   about the snapshot's commit is keyed and sorted without it
 *   (`keyedQuery`); upstream still gets the query as it came.
 */
const BODY_SHAPES = new Map([
  ['registry.npmjs.org /-/npm/v1/security/advisories/bulk', 'sets'],
  ['api.osv.dev /v1/querybatch', 'positional'],
]);

/**
 * QUERY, one query of osv.dev's batch, as its key holds it. The harness
 * installs @blinkbitcoin/app-tooling from a snapshot of this repository, the
 * consumer's lockfile pinning it to the snapshot commit's tarball, and
 * osv-scanner asks about that dependency by its commit alone:
 * `{"commit":"<SNAPSHOT>"}`, no package and no version. The snapshot moves
 * with every edit to the working tree, so that query is keyed as
 * `{"commit":"snapshot"}`; any other query, a commit other than SNAPSHOT's
 * included, is keyed as it came.
 */
function keyedQuery(query, snapshot) {
  if (!snapshot || query?.commit !== snapshot) return query;
  return { ...query, commit: 'snapshot' };
}

/**
 * The body a request is keyed on, the body sent upstream for it, and the
 * order its answer is to be put back in.
 *
 * - A JSON body (plain, or gzip by its Content-Encoding ENCODING) is keyed on
 *   `canonicalJson`: object keys sorted, arrays as they came, except where
 *   BODY_SHAPES says an array's order carries no meaning for HOST and the
 *   path of TARGET. Upstream gets BODY as it came, except for a `positional`
 *   endpoint, which gets its queries in the key's order and answers in it;
 *   ORDER then lists, for each query in sorted order, its index in BODY. The
 *   key and the sort see each query as `keyedQuery` keys it against SNAPSHOT,
 *   the commit of the snapshot the run installs; upstream sees it as it came.
 * - Any other body (empty, not JSON, another encoding) is keyed on as it came.
 */
export function canonicalBody(host, target, body, encoding = '', snapshot = '') {
  const raw = { key: body, upstream: body, order: null };
  const coding = encoding.toLowerCase();
  if (body.length === 0 || !['', 'identity', 'gzip'].includes(coding)) return raw;
  let json;
  try {
    json = JSON.parse((coding === 'gzip' ? gunzipSync(body) : body).toString('utf8'));
  } catch {
    return raw;
  }
  const shape = BODY_SHAPES.get(`${host} ${target.split('?', 1)[0]}`);
  if (shape === 'positional' && Array.isArray(json?.queries)) {
    const keyed = json.queries.map((query) => keyedQuery(query, snapshot));
    const texts = keyed.map(canonicalJson);
    const order = texts.map((_, index) => index).sort((a, b) => byCodeUnit(texts[a], texts[b]));
    const key = Buffer.from(canonicalJson({ ...json, queries: order.map((index) => keyed[index]) }));
    const upstream = Buffer.from(canonicalJson({ ...json, queries: order.map((index) => json.queries[index]) }));
    return { key, upstream, order };
  }
  if (shape === 'sets' && json && typeof json === 'object' && !Array.isArray(json)) {
    json = Object.fromEntries(
      Object.entries(json).map(([name, list]) => [
        name,
        Array.isArray(list) ? [...list].sort((a, b) => byCodeUnit(canonicalJson(a), canonicalJson(b))) : list,
      ]),
    );
  }
  return { key: Buffer.from(canonicalJson(json)), upstream: body, order: null };
}

/**
 * ANSWER, a stored answer to a `positional` request whose queries were sent
 * in sorted order, with its `results` put back in the order the client asked
 * in: ORDER[i] is where the i-th sorted query stood. An answer that is not
 * JSON with one result per query is passed on as it is.
 */
export function inLiveOrder(answer, order) {
  let json;
  try {
    json = JSON.parse(answer.toString('utf8'));
  } catch {
    return answer;
  }
  if (!Array.isArray(json?.results) || json.results.length !== order.length) return answer;
  const results = [];
  order.forEach((live, sorted) => {
    results[live] = json.results[sorted];
  });
  return Buffer.from(JSON.stringify({ ...json, results }));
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
 * missing or cannot be read as one, which a replay counts as a miss. So is an
 * entry whose body is shorter than its recorded Content-Length, which is not
 * whole; the entry of a HEAD, which holds no body, is never held to it.
 *
 * With KEEP, the entry carries the open `handle` its meta and size were read
 * through, for the caller to read the body from and close: a recording that
 * renames a new entry over FILE in between then cannot hand the client a body
 * of another length than the Content-Length the replay already sent.
 */
export async function readEntry(file, { keep = false } = {}) {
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
      const body = size - end - 1;
      const length = Number(Object(meta.headers)['content-length']) || 0;
      if (body >= length || String(meta.request).startsWith('HEAD ')) entry = { meta, offset: end + 1, size: body };
    }
  } catch {
    // Missing, a directory, or not JSON: a miss all the same.
  }
  if (entry && keep) return { ...entry, handle };
  await handle?.close();
  return entry;
}

/** The TUF repositories whose recorded timestamp.json a replay depends on: sigstore's, and GitHub's for its artifact attestations. */
export const TUF_HOSTS = ['tuf-repo-cdn.sigstore.dev', 'tuf-repo.github.com'];

/**
 * The `signed.expires` of the TUF timestamp.json recorded in CACHEDIR for
 * each of TUF_HOSTS, the earliest of them and of the Accepts each is recorded
 * under (sigstore-js asks with `*\/*`); null when none is recorded or
 * readable. A TUF client refuses an expired timestamp against the real clock
 * on every refresh, so a replay past this date fails every job that runs
 * mise's Setup.
 */
export async function recordedTufExpiry(cacheDir) {
  let earliest = null;
  for (const [host, accept] of TUF_HOSTS.flatMap((tuf) => ['*/*', ''].map((each) => [tuf, each]))) {
    const file = path.join(cacheDir, cacheKey('GET', host, '/timestamp.json', accept));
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
 *   with a body, the body in its canonical form (`canonicalBody`, with
 *   SNAPSHOTCOMMIT the snapshot whose osv.dev query is keyed without it), which is
 *   read whole before the key is made.
 * - MODE `replay`: answers from CACHEDIR only, the status, headers and body as
 *   recorded; a request never recorded gets 599, logged `missed`. With
 *   MISSEDDIR, a missed request with a body leaves that body in its canonical
 *   form, the one its key was made from, in MISSEDDIR/<sha256 of it>.json
 *   (.bin when it is not JSON), and its log line names the file as
 *   `missedBody`, relative to MISSEDDIR's parent (`missedBodyError` when it
 *   could not be written): what a key that no longer matches is diagnosed from.
 * - MODE `record`: asks upstream through FETCHIMPL once per entry and proxy:
 *   a request for an entry being recorded waits for that recording and is
 *   then answered from it, as is one for an entry this proxy has recorded,
 *   logged `recorded-earlier`. A recording that fails fails the requests
 *   waiting for it the same way (its status, message and outcome, or a
 *   broken connection for an answer cut short); a later request asks
 *   upstream again. It follows redirects to allowed hosts, sending the
 *   client's Authorization and Cookie on only while the host stays the same,
 *   and streams the final answer to the client and into CACHEDIR at once (a
 *   temporary file renamed into place, so two recordings of one key leave one
 *   whole entry). An answer `storedStatus` keeps (2xx, 3xx, 404, 410) is
 *   stored and logged `recorded`; any other is passed through and not
 *   stored, and it, an upstream that cannot be reached (502) or an answer cut
 *   short is logged `upstream-error`, with a `reason` where there is one.
 * - MODE `record-missing`: records only what CACHEDIR lacks. An entry it holds
 *   is answered from it, logged `replayed`, upstream never asked; one it
 *   lacks is recorded as in MODE `record`. An entry that changes upstream
 *   while its request stays the same (`changesUpstream`: a listing, such as
 *   an npm package document, Bundler's compact index, PyPI's simple index,
 *   mise's release listings or sigstore's TUF metadata) is asked for again with the
 *   stored answer's ETag and Last-Modified: a 304 is answered from the
 *   stored entry, logged `revalidated`, and anything else is recorded over it.
 *   Its waiters and later requests are answered as in MODE `record`.
 * - CHECKEDDIR, when given (`--checked-for RUN`: CACHEDIR/.checked/RUN), is
 *   shared by every proxy of one run, each scenario's cell having its own: an
 *   entry one of them fetched upstream in MODE `record` or `record-missing`,
 *   recorded or revalidated, leaves an empty file named for its key there, and
 *   any proxy of the run answers an entry so marked from CACHEDIR, logged
 *   `recorded-earlier`, instead of asking upstream again. Without it each
 *   cell's proxy asked for every package document of the run once more.
 * - A transient upstream failure (a lookup timeout, a refused or reset
 *   connection, a 502, 503 or 504) is tried again after each of RETRYDELAYS
 *   milliseconds (`fetchWithRetries`); only the last failure is answered and
 *   logged, its reason saying how many tries it took.
 * - LOG gets one entry per request: `{ service: 'proxy', host, method, path,
 *   status, outcome }`, and for a method with a body `body`, the sha256 of the
 *   body as it came, and `canonical`, that of the body keyed on, where the two
 *   differ (`canonicalBody`). A `recorded`, `recorded-earlier` or `missed`
 *   entry also carries `accept`, the normal Accept keyed on, and `key`, the
 *   cache key (KEYED_OUTCOMES).
 * - FETCHIMPL is `({ method, url, headers, body }) -> Promise<{ status,
 *   headers, body }>`, body a Buffer going up and a readable stream of the
 *   bytes as they came over the wire coming back; it follows no redirect.
 *   `upstreamFetch` is the real one.
 */
export function createPackageProxy({ allow, mode, cacheDir, log, fetchImpl, retryDelays = RETRY_DELAYS_MS, missedDir = null, snapshotCommit = '', checkedDir = null }) {
  const allowed = new Set(allow.map((host) => host.toLowerCase()));
  const answered = [...allowed].map((host) => (ALLOWED_PATHS.has(host) ? `${host} (${ALLOWED_PATHS.get(host).what} alone)` : host)).join(', ');
  // Record mode's own memory: the entries this proxy has stored, and those it
  // is fetching from upstream now, each with the promise of its outcome
  // (`record`). The handler carries the second as `inFlight`, for the tests.
  const session = { stored: new Set(), inFlight: new Map() };
  // Every answer still working: one goes on after its client has the body, to
  // rename its entry into place and leave its mark for the run's other proxies.
  const pending = new Set();

  const handler = (req, res) => {
    const host = hostOf(req.headers.host);
    const note = (status, outcome, where = { host, target: req.url }, extra = {}) => {
      log({ service: 'proxy', host: where.host, method: req.method, path: where.target, status, outcome, ...extra });
    };
    if (!normalTarget(req.url, host)) {
      reply(res, 403, `not allowed: ${host}${req.url} - a request path with dot segments, one a URL would rewrite, or one with a malformed escape or an encoded separator that changes its path, is never forwarded`);
      note(403, 'denied');
      return;
    }
    if (!allowedRequest(allowed, host, req.url)) {
      reply(res, 403, `not allowed: ${host}${req.url} - the package proxy answers for ${answered}`);
      note(403, 'denied');
      return;
    }
    const work = answer(req, res, { host, note, mode, cacheDir, allowed, fetchImpl, retryDelays, session, missedDir, snapshotCommit, checkedDir });
    pending.add(work);
    work.finally(() => pending.delete(work));
  };
  handler.inFlight = session.inFlight;
  // Resolves once every answer begun so far has finished, its mark included:
  // what a caller closing the proxy waits for before another proxy of the run
  // reads the marks.
  handler.idle = () => Promise.allSettled([...pending]).then(() => undefined);
  return handler;
}

/**
 * Read REQ's body whole, make its cache key, and answer it from the cache in
 * MODE `replay`, from upstream in MODE `record`, or from either in MODE
 * `record-missing`. A request whose body breaks
 * off before its end gets no answer: its client is gone.
 */
async function answer(req, res, { host, note: noteRequest, mode, cacheDir, allowed, fetchImpl, retryDelays, session, missedDir, snapshotCommit, checkedDir }) {
  let body;
  try {
    body = await buffer(req);
  } catch {
    return;
  }
  let shaped = { key: body, upstream: body, order: null };
  let hashes = {};
  if (!BODILESS.has(req.method)) {
    shaped = canonicalBody(host, req.url, body, req.headers['content-encoding'], snapshotCommit);
    hashes = { body: sha256(body), ...(shaped.key.equals(body) ? {} : { canonical: sha256(shaped.key) }) };
  }
  const accept = normalAccept(req.headers.accept);
  const key = cacheKey(req.method, host, req.url, accept, shaped.key);
  const keyed = (outcome) => (KEYED_OUTCOMES.has(outcome) ? { accept, key } : {});
  const note = (status, outcome, where, extra = {}) => noteRequest(status, outcome, where, { ...hashes, ...keyed(outcome), ...extra });
  const file = path.join(cacheDir, key);
  if (mode === 'replay') {
    const keep = missedDir && body.length > 0 ? () => keepMissedBody(missedDir, shaped.key) : null;
    await replay(req, res, { host, file, note, order: shaped.order, keep });
    return;
  }
  // One upstream fetch per entry and recording: a request this proxy is
  // already recording waits for that recording, and one it has recorded is
  // answered from it. Every job of a cell asks for the same ~2,700 full npm
  // documents (over a gigabyte, unencoded); asked upstream once per job, they
  // filled the line, and pnpm gave up on 30 MB tarballs after its 60 s
  // request timeout ("error decoding response body", ERR_PNPM_META_FETCH_FAIL).
  // Replayed from this recording: a miss there is never logged, but asked for again.
  const earlier = (status, _replayed, where, extra) => note(status, 'recorded-earlier', where, extra);
  let validators = null;
  if (mode === 'record-missing' && !changesUpstream(req.method, host, req.url)) {
    if (await replay(req, res, { host, file, note, order: shaped.order, answerMiss: false })) return;
  }
  // Fetched upstream by another proxy of this run: answered from what it stored.
  const checked = checkedDir ? path.join(checkedDir, key) : null;
  if (checked && (await marked(checked))) {
    if (await replay(req, res, { host, file, note: earlier, order: shaped.order, answerMiss: false })) return;
  }
  if (mode === 'record-missing') validators = await storedValidators(file);
  await answerRecording(req, res, {
    host, file, session, note, earlier, order: shaped.order,
    fetch: async () => {
      const outcome = await record(req, res, { host, file, note, allowed, fetchImpl, retryDelays, body: shaped.upstream, order: shaped.order, rewritten: shaped.upstream !== body, validators });
      if (outcome.stored && checked) await mark(checked);
      return outcome;
    },
  });
}

/** Whether FILE, the mark another proxy of the run leaves for an entry it fetched, is there. */
async function marked(file) {
  return stat(file).then(() => true, () => false);
}

/**
 * Leave FILE, the mark that this run fetched its entry, once the entry is
 * whole. One that cannot be written costs the run's other proxies one more
 * question upstream, never an answer.
 */
async function mark(file) {
  try {
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, '');
  } catch {
    // Asked again by the next proxy instead.
  }
}

/** Every path of the host is a listing. */
const EVERY_PATH = () => true;

/** A Maven repository's listings: a module's maven-metadata.xml (and its checksums), and Google Maven's indexes. */
const MAVEN_LISTING = (pathname) => /\/(?:maven-metadata\.xml[^/]*|master-index\.xml|group-index\.xml)$/.test(pathname);

/** RubyGems: everything but a gem or gemspec of one version (the compact index's /info/<gem> and /versions, the specs files, the API). */
const RUBYGEMS_LISTING = (pathname) => !/^\/(?:gems|quick|downloads)\//.test(pathname);

/**
 * The hosts on the allow list that serve a listing, an answer that changes
 * upstream while its request stays the same, each with a test of the path
 * that is true for one: what versions or releases exist, what an API says
 * today, or metadata that expires. A recording that kept a stale one would
 * lack the version a new pin names, and replay it to every later run.
 *
 * - registry.npmjs.org: a package document gains every version published
 *   after it was recorded; a tarball (under `/-/`) never changes.
 * - index.rubygems.org and rubygems.org: Bundler's compact index
 *   (`/info/<gem>`, `/versions`) and the specs files; a `.gem` never changes.
 * - pypi.org: the simple index and the JSON API, every path; the files are on
 *   files.pythonhosted.org.
 * - The Maven repositories: maven-metadata.xml, and Google Maven's
 *   master-index.xml and group-index.xml; dl.google.com also serves the
 *   Android SDK's repository listings (`/android/repository/*.xml`). An
 *   artifact of one version never changes.
 * - services.gradle.org: everything but `/distributions/`, the versions API above all.
 * - nodejs.org: everything but a release's own directory (`/dist/v24.1.0/`):
 *   `/dist/index.json`, `/dist/latest-*`.
 * - mise.jdx.dev: everything but a release's own files (`/v2026.1.0/...`), its
 *   releases.tsv above all; mise-versions.jdx.dev and mise-java.jdx.dev are
 *   listings of releases, every path.
 * - storage.googleapis.com: everything but a Chrome for Testing version's own
 *   downloads (`/chrome-for-testing-public/<version>/`).
 * - tuf-repo-cdn.sigstore.dev and tuf-repo.github.com (GitHub's, for artifact
 *   attestations): TUF metadata, whose timestamp expires within days.
 * - semgrep.dev (its rule packs), reactnative.directory, api.expo.dev and
 *   exp.host (what an SDK bundles, its configuration schema) are APIs whose
 *   answers change, and api.osv.dev's advisories are amended after they are
 *   published: every path.
 */
export const LISTINGS = new Map([
  ['registry.npmjs.org', (pathname) => !pathname.includes('/-/')],
  ['index.rubygems.org', RUBYGEMS_LISTING],
  ['rubygems.org', RUBYGEMS_LISTING],
  ['pypi.org', EVERY_PATH],
  ['repo.maven.apache.org', MAVEN_LISTING],
  ['repo1.maven.org', MAVEN_LISTING],
  ['maven.google.com', MAVEN_LISTING],
  ['dl.google.com', (pathname) => MAVEN_LISTING(pathname) || /^\/android\/repository\/.*\.xml$/.test(pathname)],
  ['plugins.gradle.org', MAVEN_LISTING],
  ['plugins-artifacts.gradle.org', MAVEN_LISTING],
  ['repo.reactnative.dev', MAVEN_LISTING],
  ['services.gradle.org', (pathname) => !pathname.startsWith('/distributions/')],
  ['nodejs.org', (pathname) => !/^\/(?:dist|download\/release)\/v\d/.test(pathname)],
  ['mise.jdx.dev', (pathname) => !/^\/v\d/.test(pathname)],
  ['mise-versions.jdx.dev', EVERY_PATH],
  ['mise-java.jdx.dev', EVERY_PATH],
  ['storage.googleapis.com', (pathname) => !/^\/chrome-for-testing-public\/\d/.test(pathname)],
  ['tuf-repo-cdn.sigstore.dev', EVERY_PATH],
  ['tuf-repo.github.com', EVERY_PATH],
  ['semgrep.dev', EVERY_PATH],
  ['reactnative.directory', EVERY_PATH],
  ['api.expo.dev', EVERY_PATH],
  ['exp.host', EVERY_PATH],
  ['api.osv.dev', EVERY_PATH],
]);

/**
 * The hosts on the allow list that serve only what never changes once
 * published: release assets and package files, each named by its version or
 * its hash.
 */
export const UNCHANGING_HOSTS = new Set([
  'github.com', 'objects.githubusercontent.com', 'release-assets.githubusercontent.com',
  'files.pythonhosted.org', 'downloads.gradle.org',
]);

/**
 * Whether a recorded answer to METHOD HOST TARGET can go out of date while the
 * request stays the same: a GET or a HEAD of a listing (LISTINGS). A request
 * with a body never is: it is keyed on its body, so a dependency that moved
 * asks with another body, which is a miss and recorded.
 */
export function changesUpstream(method, host, target) {
  if (!BODILESS.has(method)) return false;
  return LISTINGS.get(host)?.(target.split('?', 1)[0]) ?? false;
}

/**
 * The conditional request headers that ask upstream whether FILE's answer is
 * still current: its ETag as If-None-Match and its Last-Modified as
 * If-Modified-Since. Null when FILE holds no whole 200 answer with either.
 */
async function storedValidators(file) {
  const entry = await readEntry(file);
  if (entry?.meta.status !== 200) return null;
  const { etag, 'last-modified': lastModified } = Object(entry.meta.headers);
  if (!etag && !lastModified) return null;
  return { ...(etag ? { 'if-none-match': etag } : {}), ...(lastModified ? { 'if-modified-since': lastModified } : {}) };
}

/**
 * Answer REQ in record mode: from the entry in FILE when this proxy has
 * recorded it, after waiting for the fetch of it in flight when there is one,
 * and otherwise by FETCH, claimed in SESSION's `inFlight` for the requests
 * that come meanwhile. The look-up and the claim have no await between them,
 * so two requests that arrive together cannot both find the entry unclaimed.
 * A failed fetch fails its waiters the same way, never by asking again. An
 * entry recorded but not whole when read (every cell's proxy writes the one
 * shared cache) is asked for again, not answered as a miss.
 */
async function answerRecording(req, res, context) {
  const { host, file, session, note, earlier, order, fetch } = context;
  const running = session.inFlight.get(file);
  if (running) {
    const outcome = await running;
    if (!outcome.stored) {
      failAgain(res, note, outcome);
      return;
    }
  }
  if (running || session.stored.has(file)) {
    if (await replay(req, res, { host, file, note: earlier, order, answerMiss: false })) return;
    session.stored.delete(file);
    await answerRecording(req, res, context);
    return;
  }
  const recording = fetch();
  session.inFlight.set(file, recording);
  try {
    if ((await recording).stored) session.stored.add(file);
  } finally {
    session.inFlight.delete(file);
  }
}

/**
 * Answer RES, a request that waited for another one's fetch of the same entry,
 * as that fetch failed (FAILURE, as `record` resolves to it): the same status,
 * message and log outcome, or the connection broken when the answer was cut
 * short after its status went out.
 */
function failAgain(res, note, { status, outcome, message, where, extra, cut }) {
  if (cut) res.destroy();
  else reply(res, status, message);
  note(status, outcome, where, extra);
}

/**
 * Write KEY, a missed request's body as its cache key was made from it, to
 * DIR/<sha256 of KEY>.json (.bin when KEY is not JSON); resolves to the log
 * fields that name it, `missedBody` relative to DIR's parent, or to
 * `missedBodyError` when it could not be written. A miss is answered either way.
 */
async function keepMissedBody(dir, key) {
  let json = true;
  try {
    JSON.parse(key.toString('utf8'));
  } catch {
    json = false;
  }
  const name = `${sha256(key)}.${json ? 'json' : 'bin'}`;
  try {
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, name), key);
  } catch (error) {
    return { missedBodyError: `${path.join(dir, name)}: ${error.message}` };
  }
  return { missedBody: path.join(path.basename(dir), name) };
}

/** The npm registry's abbreviated metadata Accept, as `normalAccept` keeps it (npm, npx, corepack and pnpm). */
export const ABBREVIATED_METADATA = 'application/vnd.npm.install-v1+json;q=1.0,application/json;q=0.8,*/*';

/**
 * The Accept values the full metadata document answers: the abbreviated one,
 * whose document is a subset of it, and `*\/*`, which registry.npmjs.org
 * answers with the full document itself (the same ETag).
 */
const SERVED_FULL = new Set([ABBREVIATED_METADATA, '*/*']);

/** The Accept values, as `normalAccept` keeps them, that pnpm asks the full metadata document with. */
export const FULL_METADATA = ['application/json;q=1.0,*/*', 'application/json'];

/**
 * The entry REQ is answered from, the file it is in, and whether it is a GET's
 * answering a HEAD: KEYED, the request's own entry, when there is one, else
 * the first of these that is recorded. A HEAD's GET of the same URL and Accept
 * (headers only: a client whose cache was cold when it was recorded GETs what
 * it later, warm, only HEADs, pnpm with a restored store). And for an
 * abbreviated metadata request to registry.npmjs.org, the full document of the
 * same URL (FULL_METADATA), a superset of the abbreviated one, and the same for
 * a `*\/*` request (SERVED_FULL): pnpm 12 asks one package's metadata
 * abbreviated in one run and in full in another, by what its metadata cache
 * holds, and HEADs it with `*\/*` in some runs alone, and a replay must not
 * miss a package its recording asked for only in full. `entry` is null when none is recorded.
 */
async function recordedEntry(req, host, keyed) {
  const accept = normalAccept(req.headers.accept);
  const accepts = [accept];
  if (host === 'registry.npmjs.org' && SERVED_FULL.has(accept) && BODILESS.has(req.method)) accepts.push(...FULL_METADATA);
  const candidates = accepts.flatMap((each) => [
    { method: req.method, accept: each },
    ...(req.method === 'HEAD' ? [{ method: 'GET', accept: each }] : []),
  ]);
  for (const { method, accept: each } of candidates) {
    const file = method === req.method && each === accept ? keyed : path.join(path.dirname(keyed), cacheKey(method, host, req.url, each));
    const entry = await readEntry(file, { keep: true });
    if (entry) return { entry, file, fromGet: method !== req.method };
  }
  return { entry: null, file: keyed, fromGet: false };
}

/**
 * Answer REQ from its recorded entry (`recordedEntry`), stamping the entry's
 * modification time with now, or with 599 when there is none. Resolves
 * to whether there was an entry; with ANSWERMISS false, a miss is left
 * unanswered and unlogged, for the caller to ask upstream. KEEP, when given,
 * keeps a missed body and resolves to the log fields naming it.
 */
async function replay(req, res, { host, file: keyed, note, order, answerMiss = true, keep = null }) {
  const { entry, file, fromGet } = await recordedEntry(req, host, keyed);
  if (!entry) {
    if (!answerMiss) return false;
    const kept = keep ? await keep() : {};
    reply(res, 599, `not recorded: ${req.method} ${host}${req.url} - run make test-integration ARGS=--record-missing`);
    note(599, 'missed', undefined, kept);
    return false;
  }
  // The entry's modification time is when it was last served or recorded:
  // prune-caches.sh removes an entry neither for two weeks. One utimes per hit;
  // a cache it cannot stamp still answers.
  const now = new Date();
  await utimes(file, now, now).catch(ignore);
  const headers = { ...entry.meta.headers };
  // The body is read through the handle the entry was measured through, never
  // by opening the file again, so it is exactly entry.size bytes.
  const { handle } = entry;
  if (order) {
    const body = Buffer.alloc(entry.size);
    await handle.read(body, 0, entry.size, entry.offset);
    await handle.close();
    const live = inLiveOrder(body, order);
    res.writeHead(entry.meta.status, { ...headers, 'content-length': String(live.length) });
    note(entry.meta.status, 'replayed');
    res.end(live);
    return true;
  }
  if (req.method !== 'HEAD' || fromGet) headers['content-length'] = String(entry.size);
  res.writeHead(entry.meta.status, headers);
  note(entry.meta.status, 'replayed');
  // A client gone while it waited for a recording has nothing to pipe into,
  // and an empty body nothing to read.
  if (req.method === 'HEAD' || res.destroyed || entry.size === 0) {
    await handle.close();
    if (!res.destroyed) res.end();
  } else {
    pipeline(handle.createReadStream({ start: entry.offset, end: entry.offset + entry.size - 1 }), res, ignore);
  }
  return true;
}

/**
 * Ask upstream for REQ, following redirects to allowed hosts, and answer with
 * what comes back. Resolves to `{ stored: true }` when the answer was stored
 * in FILE, else to how it failed, for `failAgain`: `{ stored: false, status,
 * outcome, message, where, extra }`, with `cut` for an answer cut short.
 */
async function record(req, res, context) {
  const { host, file, note, allowed, fetchImpl, retryDelays, order, rewritten, validators = null } = context;
  let { body } = context;
  const first = `https://${host}${req.url}`;
  // The client's own conditional headers are dropped (DROPPED_REQUEST); these
  // are the stored answer's, and their 304 is never stored.
  let headers = { ...without(req.headers, DROPPED_REQUEST), ...validators, 'accept-encoding': 'identity' };
  // A body rewritten into its canonical form goes up as plain JSON.
  if (rewritten) delete headers['content-encoding'];
  const fail = (status, outcome, message, where, extra) => {
    reply(res, status, message);
    note(status, outcome, where, extra);
    return { stored: false, status, outcome, message, where, extra };
  };
  const upstreamError = (reason) => fail(502, 'upstream-error', `upstream error: ${reason}`, undefined, { reason });
  let method = req.method;
  let url = first;
  for (let hops = 0; hops <= MAX_REDIRECTS; hops += 1) {
    let answer;
    try {
      answer = await fetchWithRetries(fetchImpl, { method, url, headers, body }, retryDelays);
    } catch (error) {
      return upstreamError(`${url}: ${error.message}${error.tries > 1 ? ` (after ${error.tries} tries)` : ''}`);
    }
    if (validators && answer.status === 304) {
      answer.body.resume();
      const revalidated = (status, _replayed, where, extra) => note(status, 'revalidated', where, extra);
      if (await replay(req, res, { host, file, note: revalidated, order, answerMiss: false })) return { stored: true };
      // The entry went between the question and the answer: ask for it whole.
      return record(req, res, { ...context, validators: null });
    }
    const location = REDIRECTS.has(answer.status) ? answer.headers.location : undefined;
    if (!location) return keep(req, res, { answer, file, note, first, url, order });
    answer.body.resume();
    if (dotSegments(location)) {
      return fail(403, 'denied', `not allowed: a redirect from ${url} to a location with dot segments, ${location}`);
    }
    const next = URL.parse(location, url);
    if (!next) return upstreamError(`${url} redirects to ${location}, which is not a URL`);
    const target = `${next.pathname}${next.search}`;
    if (!allowedRequest(allowed, next.hostname, target)) {
      return fail(403, 'denied', `not allowed: ${next.hostname}${target} (a redirect from ${url})`, { host: next.hostname, target });
    }
    if (answer.status === 303) {
      method = 'GET';
      body = Buffer.alloc(0);
    }
    if (next.host !== new URL(url).host) headers = without(headers, CREDENTIALS);
    url = next.href;
  }
  return upstreamError(`more than ${MAX_REDIRECTS} redirects from ${first}`);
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
 * Pass ANSWER on to RES. One `storedStatus` keeps is also written to a
 * temporary file beside FILE, as its meta line and then the body as it came,
 * and renamed onto FILE once whole, then logged; any other is passed through
 * only. A write that fails drops the upstream connection too, rather than
 * leaving it open until the upstream timeout. Resolves as `record` does.
 */
async function keep(req, res, { answer, file, note, first, url, order }) {
  const headers = without(answer.headers, DROPPED_RESPONSE);
  const metaLine = (stored) => `${JSON.stringify({ status: answer.status, headers: stored, request: `${req.method} ${first}`, from: url })}\n`;
  if (order && storedStatus(answer.status)) return keepReordered(res, { answer, file, note, headers, metaLine, order });
  res.writeHead(answer.status, headers);
  if (!storedStatus(answer.status)) {
    pipeline(answer.body, res, ignore);
    note(answer.status, 'upstream-error', undefined, { from: url });
    return { stored: false, status: answer.status, outcome: 'upstream-error', message: `upstream error: ${url} answered ${answer.status}`, extra: { from: url } };
  }
  const temporary = `${file}.${randomUUID()}.tmp`;
  const out = createWriteStream(temporary);
  out.write(metaLine(headers));
  answer.body.pipe(out);
  answer.body.pipe(res);
  try {
    await Promise.all([finished(answer.body), finished(out)]);
    await rename(temporary, file);
    note(answer.status, 'recorded');
    return { stored: true };
  } catch (error) {
    out.destroy();
    res.destroy();
    answer.body.destroy();
    await rm(temporary, { force: true });
    return cutShort(note, answer.status, error);
  }
}

/** Log an answer with STATUS cut short by ERROR, and resolve as `record` does for it. */
function cutShort(note, status, error) {
  const extra = { reason: error.message };
  note(status, 'upstream-error', undefined, extra);
  return { stored: false, status, outcome: 'upstream-error', extra, cut: true };
}

/**
 * Store ANSWER to a `positional` request as it came, in the sorted order its
 * queries went up in, and pass it on to RES with its results in the order the
 * client asked in (`inLiveOrder`). An answer cut short, or one that cannot be
 * stored, breaks the client connection and is logged `upstream-error` with
 * the reason.
 */
async function keepReordered(res, { answer, file, note, headers, metaLine, order }) {
  let body;
  try {
    body = await buffer(answer.body);
  } catch (error) {
    res.destroy();
    return cutShort(note, answer.status, error);
  }
  const temporary = `${file}.${randomUUID()}.tmp`;
  // Read whole, the body's own length is what the entry records, so a reader can tell it whole.
  const meta = metaLine({ ...headers, 'content-length': String(body.length) });
  try {
    await writeFile(temporary, Buffer.concat([Buffer.from(meta), body]));
    await rename(temporary, file);
  } catch (error) {
    // A cache that cannot be written (a full disk, a directory gone) fails
    // this request as `keep` fails it, logged with the reason; never the proxy.
    await rm(temporary, { force: true });
    res.destroy();
    return cutShort(note, answer.status, error);
  }
  note(answer.status, 'recorded');
  const live = inLiveOrder(body, order);
  res.writeHead(answer.status, { ...headers, 'content-length': String(live.length) });
  res.end(live);
  return { stored: true };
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

/**
 * Remove the temporary entries (`*.tmp`) in DIR older than MAXAGE
 * milliseconds by NOW: those a recording killed mid-write left behind, which
 * no reader ever opens but the cache would carry on. Resolves to the names
 * removed; one that goes away first, or cannot be removed, is skipped.
 */
export async function sweepTemporaries(dir, { now = Date.now(), maxAge = TEMPORARY_MAX_AGE_MS } = {}) {
  const removed = [];
  for (const name of await readdir(dir)) {
    if (!name.endsWith('.tmp')) continue;
    const file = path.join(dir, name);
    try {
      if (now - (await stat(file)).mtimeMs < maxAge) continue;
      await rm(file);
    } catch {
      continue;
    }
    removed.push(name);
  }
  return removed;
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
 * the log writer, the upstream and the stop signal arrive through the second
 * argument, so the tests reach every path in-process.
 */
export async function main(
  argv,
  { stdout = process.stdout, stderr = process.stderr, append = appendFileSync, fetchImpl, stopped, signals = process } = {},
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
        'missed-bodies': { type: 'string' },
        'snapshot-commit': { type: 'string', default: '' },
        'checked-for': { type: 'string', default: '' },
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
  const run = values['checked-for'];
  // A run's id names a directory under the cache, so it is one plain name.
  const runName = run === '' || /^[A-Za-z0-9][A-Za-z0-9-]*$/.test(run);
  if (!['record', 'record-missing', 'replay'].includes(values.mode) || !complete || listenPort === null || !runName) {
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
      missedDir: values['missed-bodies'] ?? null,
      snapshotCommit: values['snapshot-commit'],
      checkedDir: run ? path.join(values.cache, '.checked', run) : null,
    });
    server = https.createServer({ cert: readFileSync(values.cert), key: readFileSync(values.key) }, handler);
  } catch (error) {
    stderr.write(`package-proxy: ${error.message}\n`);
    return 1;
  }
  const swept = await sweepTemporaries(values.cache);
  if (swept.length > 0) stderr.write(`package-proxy: swept ${swept.length} temporary entries a killed recording left\n`);
  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(listenPort, '0.0.0.0', resolve);
    });
  } catch (error) {
    stderr.write(`package-proxy: could not listen on port ${listenPort}: ${error.message}\n`);
    return 1;
  }
  const stop = stopped ?? whenSignalled(signals);
  stdout.write(`ready port=${server.address().port} mode=${values.mode} hosts=${values.allow.length}\n`);
  await stop;
  await new Promise((resolve) => {
    server.close(() => resolve());
    server.closeAllConnections();
  });
  return 0;
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2));
