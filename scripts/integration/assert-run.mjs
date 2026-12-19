#!/usr/bin/env node
// Check one integration scenario's run directory against its expect.json
// (scripts/integration/run.sh calls it once the scenario's act run has ended).
//
//   assert-run.mjs RUN_DIR SCENARIO_DIR
//
// RUN_DIR is <run>/<scenario>/: act.jsonl (act --json), artifacts/ (act's
// artifact server), requests.jsonl (the fakes' lines) and github-state.json
// (the fake GitHub's GET /__state). SCENARIO_DIR is test/integration/scenarios/
// <scenario>/: expect.json, and optionally sink-allowed (hosts, one per line,
// the scenario reaches on purpose). A file that is missing counts as empty.
//
// expect.json, every field but jobs optional:
//   jobs       { "<job>": "success|failure|skipped|cancelled" }. A job is named
//              by its act jobID: the job's own id in the workflow that defines
//              it (`prepare`, also for a job of a called workflow). When one
//              jobID ran under two act `job` paths (the same called workflow
//              used twice), the bare id fails naming both paths, and the job
//              is named by its path instead: act's `job` field, each segment
//              trimmed, joined by "/" (`Push iOS listing/Publish store/Store`).
//              A job's result is its `jobResult`; a job act skipped (a
//              "Skipping job" or "Skipping unsupported platform" line) is
//              `skipped`; a job act wrote no result for is `none`. `skipped`
//              is also met by `none`: act writes the skip of an `if:` that is
//              false at debug level only, so in an info log such a job, like
//              one whose needs failed (skipped on GitHub too), has no line. A
//              key that names no job fails listing the run's job ids (ten at
//              most). When RUN_DIR holds declared-jobs.json (run.sh writes
//              it: {"ids": [...], "names": [...]}, every job the caller
//              graph declares, called workflows included, and among the
//              names each called workflow's own name: (its file name when it
//              has none), the middle segment of act's CALLING-JOB/WORKFLOW/JOB),
//              a key that names no declared job fails before its result is
//              read, so a misspelled `skipped` cannot pass on the missing
//              line: a bare key must be a declared id, and each segment of a
//              path a declared id or name (a path one segment of which names
//              none fails naming that segment, whatever result it expects).
//              A name holding an expression, known only at run time, stands
//              for each single-quoted string in it.
//   errors     { "<job>": ["text", ...] }: each text must appear in the `arg`
//              of at least one act.jsonl entry with `command: "error"` (a
//              step's `::error::` line, as act records it) of that job, else
//              the scenario fails naming the job and the missing text, so a
//              job expected to fail is held to the failure it means. The job
//              is named as under jobs, and checked against declared-jobs.json
//              the same way.
//   artifacts  names that must be present under artifacts/.
//   github     matched against github-state.json, the fake GitHub's flat view of
//              one repository: refs {"tags/v1.2.3": sha, "heads/gh-pages":
//              sha} (no leading "refs/"), releases [{tag, name, draft,
//              prerelease, assets: ["app.aab"]}], pushes [{ref, sha}],
//              dispatches, runs, pulls, sarifs. `refs` is matched key by key;
//              every list needs each expected entry present, compared by the
//              fields it gives.
//   requests   { "<service>": N | ">=N" }. A service counts its lines;
//              `denied`, `forbidden`, `missed` and `undeclared` count lines
//              with that outcome across services (`error` and
//              `upstream-error` too); `forbidden` is a write the token's
//              permissions do not allow, named with its job, so a scenario
//              that proves a refusal expects its count.
//              `upstream-error` leaves out an answer cut short (a status
//              below 500 with a `reason`: upstream closed the connection
//              partway through the body) that a later line of the same
//              service, method, host and path shows the client's retry got:
//              `recorded`, `recorded-earlier`, `revalidated`, `replayed` or `served`. A cut
//              with no such retry, and every 5xx or unreachable upstream,
//              still counts;
//              `sink` counts the sink lines whose
//              host sink-allowed does not list. `stores`, `undeclared`,
//              `denied`, `forbidden`, `missed`, `error`, `upstream-error` and `sink`
//              default to 0. A failed count names the requests (METHOD host
//              path and the fake's detail, five at most).
//   "<any>" anywhere in a github expectation matches any present value.
//
// Exit: 0 every expectation held; 1 one failed; 2 a usage error, an
// expect.json that is missing or invalid, or a github-state.json,
// ota-state.json or declared-jobs.json that is there but is not JSON (or, for
// declared-jobs.json, not its shape). A missing github-state.json or
// ota-state.json counts as empty, so a github or ota expectation fails (1) as
// if the run had done nothing; a missing declared-jobs.json checks no key
// against the declared jobs. verdict.json is written for 0 and 1.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export const USAGE = 'usage: assert-run.mjs RUN_DIR SCENARIO_DIR';

const RESULTS = ['success', 'failure', 'skipped', 'cancelled'];
const FIELDS = ['jobs', 'errors', 'artifacts', 'github', 'ota', 'requests'];
// The harness's own fields: run.sh reads them (the settings, the time limits,
// the scenarios it needs, the repository), so this program accepts and ignores them.
const HARNESS_FIELDS = ['set', 'timeoutSeconds', 'stallSeconds', 'jobTimeoutSeconds', 'needs', 'repository'];
/** The lists of the OTA fake's state: each platform's updates, and the manifests asked for. */
const OTA_FIELDS = ['ios', 'android', 'manifests'];
const OUTCOME_COUNTS = ['denied', 'forbidden', 'missed', 'undeclared', 'error', 'upstream-error'];
const DEFAULT_REQUESTS = { stores: 0, undeclared: 0, denied: 0, forbidden: 0, missed: 0, error: 0, 'upstream-error': 0, sink: 0 };
const NAMED_REQUESTS = 5;
const NAMED_JOB_IDS = 10;
const RECORD_HINT = 'run make test-integration ARGS=--record-missing';

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const show = (value) => (value === undefined ? 'none' : JSON.stringify(value));

/** The JSON of a file, or the fallback when it is missing. */
function readJson(file, fallback) {
  if (!existsSync(file)) return fallback;
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    throw new Error(`cannot read ${file}: ${error.message}`);
  }
}

/** The parsed lines of a JSON lines file; blank and unparsable lines are skipped. */
function readLines(file) {
  if (!existsSync(file)) return [];
  const entries = [];
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    try {
      entries.push(JSON.parse(line));
    } catch {
      // not an entry: act prints plain text now and then
    }
  }
  return entries;
}

/** Whether `actual` meets `expected`: by the fields expected gives only. */
function matches(expected, actual) {
  if (expected === '<any>') return actual !== undefined;
  if (Array.isArray(expected)) {
    return Array.isArray(actual) && expected.every((entry) => actual.some((candidate) => matches(entry, candidate)));
  }
  if (isObject(expected)) {
    return isObject(actual) && Object.entries(expected).every(([key, value]) => matches(value, actual[key]));
  }
  return actual === expected;
}

/** act's line for a job it did not run: an `if:` that is false, or a runner label with no image. */
const SKIP_MESSAGE = /Skipping (job '|unsupported platform)/;

/** act's `job` field with each segment trimmed: act pads job names with spaces. */
const trimPath = (job) => job.split('/').map((segment) => segment.trim()).join('/');

/**
 * Each job's result by its trimmed act path, the paths each act jobID ran
 * under, in the order act first wrote them, and each path's error lines (the
 * `arg` of its `command: "error"` entries).
 */
function jobResults(runDir) {
  const results = {};
  const pathsById = new Map();
  const errorsByPath = {};
  for (const entry of readLines(path.join(runDir, 'act.jsonl'))) {
    if (typeof entry.jobID !== 'string' || entry.jobID === '' || typeof entry.job !== 'string') continue;
    const jobPath = trimPath(entry.job);
    const paths = pathsById.get(entry.jobID) ?? [];
    if (!paths.includes(jobPath)) pathsById.set(entry.jobID, [...paths, jobPath]);
    if (entry.command === 'error' && typeof entry.arg === 'string') errorsByPath[jobPath] = [...(errorsByPath[jobPath] ?? []), entry.arg];
    if (typeof entry.jobResult === 'string') results[jobPath] = entry.jobResult;
    else if (SKIP_MESSAGE.test(String(entry.msg)) && !(jobPath in results)) results[jobPath] = 'skipped';
  }
  return { results, pathsById, errorsByPath };
}

/** The verdict's view of the jobs: by jobID, or by path for an id that ran under two. */
function jobsSeen({ results, pathsById }) {
  const jobs = {};
  for (const [id, paths] of pathsById) {
    if (paths.length === 1) jobs[id] = results[paths[0]] ?? 'none';
    else for (const jobPath of paths) jobs[jobPath] = results[jobPath] ?? 'none';
  }
  return jobs;
}

/** The job ids of the run, ten at most and how many more, for a key that matched none. */
function describeIds(pathsById) {
  const ids = [...pathsById.keys()];
  if (ids.length === 0) return 'the run has no jobs';
  const named = ids.slice(0, NAMED_JOB_IDS);
  if (ids.length > NAMED_JOB_IDS) named.push(`and ${ids.length - NAMED_JOB_IDS} more`);
  return `the run's job ids: ${named.join(', ')}`;
}

/**
 * The names a declared job NAME can run under. A plain name is itself; a name
 * holding an expression (`${{ inputs.direction == 'pull' && 'Pull iOS listing'
 * || 'Push iOS listing' }}`) is only resolved at run time, so it stands for
 * each single-quoted string in it, a doubled quote read as one, as the
 * expression syntax writes them.
 */
function namesOf(name) {
  if (!name.includes('${{')) return [name];
  return [...name.matchAll(/'((?:[^']|'')*)'/g)].map(([, literal]) => literal.replaceAll("''", "'"));
}

/**
 * The failure of a key of FIELD (`jobs`, `errors`) that names no job the
 * caller graph declares, or undefined; always undefined without a
 * declared-jobs.json.
 */
function checkDeclared(name, declared, field = 'jobs') {
  if (!declared) return undefined;
  const names = new Set(declared.names.flatMap(namesOf));
  if (!name.includes('/')) {
    // A bare key is a job's id, or the path act writes for a job the caller
    // runs itself: its name, one segment.
    return declared.ids.includes(name) || names.has(name)
      ? undefined
      : `${field}.${name}: the caller declares no job ${name}; it has: ${declared.ids.join(', ')}`;
  }
  // A path names a job at each level (act's `job` field): every segment must
  // be a declared id or job name, or the path names no job the run can have.
  const unknown = name.split('/').find((segment) => !declared.ids.includes(segment) && !names.has(segment));
  if (unknown === undefined) return undefined;
  return `${field}.${name}: the caller declares no job ${unknown}, which the path names; it has: ${declared.names.join(', ')}`;
}

/** The declared jobs in RUN_DIR's declared-jobs.json, or null when it has none. */
function readDeclared(runDir) {
  const declared = readJson(path.join(runDir, 'declared-jobs.json'), null);
  if (declared === null) return null;
  if (!isObject(declared) || !Array.isArray(declared.ids) || !Array.isArray(declared.names)) {
    throw new Error(`${path.join(runDir, 'declared-jobs.json')}: must be {"ids": [...], "names": [...]}`);
  }
  return declared;
}

/** The failure of one job expectation, or undefined when it held. */
function checkJob(name, expected, { results, pathsById }) {
  const paths = pathsById.get(name) ?? [];
  if (paths.length > 1) {
    return `jobs.${name}: act ran job id ${name} as ${paths.join(' and ')}; name the job by one of those paths`;
  }
  const known = paths.length === 1 || [...pathsById.values()].some((each) => each.includes(name));
  const got = results[paths[0] ?? name];
  if (got === expected || (got === undefined && expected === 'skipped')) return undefined;
  const ids = known ? '' : ` (${describeIds(pathsById)})`;
  return `jobs.${name}: expected ${expected}, got ${got ?? 'none'}${ids}`;
}

/**
 * The failures of one errors expectation: each of TEXTS that no error line
 * of the job NAME holds. NAME is resolved as a jobs key is: a jobID that ran
 * under one path, or a trimmed path; one that ran under two is ambiguous.
 */
function checkErrors(name, texts, { pathsById, errorsByPath }) {
  const paths = pathsById.get(name) ?? [name];
  if (paths.length > 1) return [`errors.${name}: act ran job id ${name} as ${paths.join(' and ')}; name the job by one of those paths`];
  const lines = errorsByPath[paths[0]] ?? [];
  const known = pathsById.has(name) || [...pathsById.values()].some((each) => each.includes(name));
  const ids = known ? '' : ` (${describeIds(pathsById)})`;
  return texts
    .filter((text) => !lines.some((line) => line.includes(text)))
    .map((text) => `errors.${name}: expected an error containing ${JSON.stringify(text)}, got ${holds(lines)}${ids}`);
}

/** The outcomes of a request that got its answer: stored, or answered from a store. */
const ANSWERED = ['recorded', 'recorded-earlier', 'revalidated', 'replayed', 'served'];

/** Whether ENTRY is an answer cut short partway through its body: a status below 500 with a reason. */
const cutShort = (entry) => entry.outcome === 'upstream-error' && typeof entry.reason === 'string' && entry.status < 500;

/** The request ENTRY was for, to tell a retry of it. */
const requestKey = (entry) => JSON.stringify([entry.service, entry.method, entry.host, entry.path]);

/**
 * The lines of `requests.jsonl`, as a function from a key to the entries it
 * counts. A cut-short answer that a later request for the same thing got is
 * not an `upstream-error`: the client retried, and the retry was answered.
 */
function requestCounter(runDir, allowedHosts) {
  const entries = readLines(path.join(runDir, 'requests.jsonl'));
  const retried = new Set();
  const answeredLater = new Set();
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index];
    if (cutShort(entry) && answeredLater.has(requestKey(entry))) retried.add(entry);
    if (ANSWERED.includes(entry.outcome)) answeredLater.add(requestKey(entry));
  }
  return (key) =>
    entries.filter((entry) => {
      if (key === 'sink') return entry.service === 'sink' && !allowedHosts.includes(entry.host);
      if (key === 'upstream-error') return entry.outcome === key && !retried.has(entry);
      if (OUTCOME_COUNTS.includes(key)) return entry.outcome === key;
      return entry.service === key;
    });
}

/**
 * `METHOD host path`, with the fake's `detail` in brackets when it gives one
 * (an undeclared GraphQL request's operation), distinct, five at most and how
 * many more.
 */
function describeRequests(entries) {
  const distinct = [
    ...new Set(
      entries.map((entry) => [entry.method, entry.host ?? '(no host)', entry.path, entry.detail && `(${entry.detail})`].filter(Boolean).join(' ')),
    ),
  ];
  const named = distinct.slice(0, NAMED_REQUESTS);
  if (distinct.length > NAMED_REQUESTS) named.push(`and ${distinct.length - NAMED_REQUESTS} more`);
  return named.join('; ');
}

/** Whether `count` meets a number or `>=N`. */
const meets = (expected, count) => (typeof expected === 'number' ? count === expected : count >= Number(expected.slice(2)));

/** The artifact names under DIR: the directories of DIR and those one level down (a run id's). */
function artifactNames(dir) {
  const names = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    names.push(entry.name);
    if (entry.isDirectory()) names.push(...readdirSync(path.join(dir, entry.name)));
  }
  return names;
}

/** What a list holds, for a failure: `none` when empty, else up to three entries and how many more. */
function holds(list) {
  if (list.length === 0) return 'none';
  const more = list.length > 3 ? ` and ${list.length - 3} more` : '';
  return `${list.slice(0, 3).map((entry) => JSON.stringify(entry)).join(', ')}${more}`;
}

/**
 * The failures of the OTA fake's state, `ota-state.json` (fake-ota.mjs's
 * `/__state`: `{ota: {ios, android, manifests}}`), against `expected`: each
 * entry of a list must match one the state holds, by the fields it gives.
 */
function checkOta(runDir, expected) {
  const failures = [];
  const state = readJson(path.join(runDir, 'ota-state.json'), {});
  const ota = isObject(state.ota) ? state.ota : {};
  for (const [field, entries] of Object.entries(expected)) {
    const actual = Array.isArray(ota[field]) ? ota[field] : [];
    entries.forEach((entry, index) => {
      if (!actual.some((candidate) => matches(entry, candidate))) {
        failures.push(`ota.${field}[${index}]: expected ${show(entry)}, got ${holds(actual)}`);
      }
    });
  }
  return failures;
}

/**
 * The failures of the run in `runDir` against `expect`, and what was seen.
 * `allowedHosts` are the sink hosts the scenario reaches on purpose.
 */
export function assertRun(runDir, expect, allowedHosts) {
  const failures = [];
  const ran = jobResults(runDir);
  const declared = readDeclared(runDir);
  for (const [name, expected] of Object.entries(expect.jobs)) {
    const failure = checkDeclared(name, declared) ?? checkJob(name, expected, ran);
    if (failure) failures.push(failure);
  }
  for (const [name, texts] of Object.entries(expect.errors ?? {})) {
    const undeclared = checkDeclared(name, declared, 'errors');
    failures.push(...(undeclared ? [undeclared] : checkErrors(name, texts, ran)));
  }
  const jobs = jobsSeen(ran);

  const artifactsDir = path.join(runDir, 'artifacts');
  // act's artifact server keeps each upload under artifacts/<run id>/<name>/.
  const artifacts = existsSync(artifactsDir) ? artifactNames(artifactsDir) : [];
  for (const name of expect.artifacts ?? []) {
    if (!artifacts.includes(name)) failures.push(`artifacts.${name}: expected present, got missing`);
  }

  const state = readJson(path.join(runDir, 'github-state.json'), {});
  for (const [field, expected] of Object.entries(expect.github ?? {})) {
    if (isObject(expected)) {
      for (const [key, value] of Object.entries(expected)) {
        const actual = isObject(state[field]) ? state[field][key] : undefined;
        if (!matches(value, actual)) failures.push(`github.${field}.${key}: expected ${show(value)}, got ${show(actual)}`);
      }
      continue;
    }
    const actual = Array.isArray(state[field]) ? state[field] : [];
    expected.forEach((entry, index) => {
      if (!actual.some((candidate) => matches(entry, candidate))) {
        failures.push(`github.${field}[${index}]: expected ${show(entry)}, got ${holds(actual)}`);
      }
    });
  }

  failures.push(...checkOta(runDir, expect.ota ?? {}));

  const count = requestCounter(runDir, allowedHosts);
  const wanted = { ...DEFAULT_REQUESTS, ...expect.requests };
  const requests = {};
  for (const [key, expected] of Object.entries(wanted)) {
    const seen = count(key);
    requests[key] = seen.length;
    if (meets(expected, seen.length)) continue;
    const named = seen.length > 0 ? `: ${describeRequests(seen)}` : '';
    const hint = key === 'missed' ? ` (${RECORD_HINT})` : '';
    failures.push(`requests.${key}: expected ${expected}, got ${seen.length}${named}${hint}`);
  }
  return { ok: failures.length === 0, failures, jobs, requests };
}

/** The expect.json at `file`, or an Error saying what is wrong with it. */
function readExpect(file) {
  let expect;
  try {
    expect = JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    throw new Error(`cannot read ${file}: ${error.message}`);
  }
  const bad = (why) => new Error(`${file}: ${why}`);
  if (!isObject(expect)) throw bad('must be a JSON object');
  const unknown = Object.keys(expect).filter((key) => !FIELDS.includes(key) && !HARNESS_FIELDS.includes(key));
  if (unknown.length > 0) throw bad(`unknown field ${unknown.join(', ')} (fields: ${FIELDS.join(', ')})`);
  if (!isObject(expect.jobs)) throw bad('"jobs" is required and must be an object');
  for (const [name, result] of Object.entries(expect.jobs)) {
    if (!RESULTS.includes(result)) throw bad(`jobs.${name} must be one of ${RESULTS.join(', ')}`);
  }
  if (expect.errors !== undefined && !isObject(expect.errors)) throw bad('"errors" must be an object');
  for (const [name, texts] of Object.entries(expect.errors ?? {})) {
    if (!Array.isArray(texts) || !texts.every((text) => typeof text === 'string' && text !== '')) throw bad(`errors.${name} must be a list of texts`);
  }
  if (expect.artifacts !== undefined && !Array.isArray(expect.artifacts)) throw bad('"artifacts" must be a list of names');
  if (expect.github !== undefined && !isObject(expect.github)) throw bad('"github" must be an object');
  if (expect.ota !== undefined && !isObject(expect.ota)) throw bad('"ota" must be an object');
  for (const [field, entries] of Object.entries(expect.ota ?? {})) {
    if (!OTA_FIELDS.includes(field)) throw bad(`unknown field ota.${field} (fields: ${OTA_FIELDS.join(', ')})`);
    if (!Array.isArray(entries)) throw bad(`ota.${field} must be a list`);
  }
  if (expect.requests !== undefined && !isObject(expect.requests)) throw bad('"requests" must be an object');
  for (const [key, value] of Object.entries(expect.requests ?? {})) {
    const valid = (Number.isInteger(value) && value >= 0) || (typeof value === 'string' && /^>=\d+$/.test(value));
    if (!valid) throw bad(`requests.${key} must be a count or ">=N"`);
  }
  return expect;
}

export function main(argv, { stdout, stderr }) {
  if (argv.length !== 2 || argv[0].startsWith('-')) {
    stderr.write(`${USAGE}\n`);
    return 2;
  }
  const [runDir, scenarioDir] = argv;
  let expect;
  try {
    expect = readExpect(path.join(scenarioDir, 'expect.json'));
  } catch (error) {
    stderr.write(`assert-run: ${error.message}\n`);
    return 2;
  }
  const allowedFile = path.join(scenarioDir, 'sink-allowed');
  const allowedHosts = existsSync(allowedFile)
    ? readFileSync(allowedFile, 'utf8').split('\n').map((host) => host.trim()).filter((host) => host !== '')
    : [];
  let verdict;
  try {
    verdict = assertRun(runDir, expect, allowedHosts);
  } catch (error) {
    stderr.write(`assert-run: ${error.message}\n`);
    return 2;
  }
  writeFileSync(path.join(runDir, 'verdict.json'), `${JSON.stringify(verdict, null, 2)}\n`);
  if (verdict.ok) {
    stdout.write(`assert-run: ${runDir} passed\n`);
    return 0;
  }
  for (const failure of verdict.failures) stderr.write(`assert-run: ${failure}\n`);
  return 1;
}

if (import.meta.main) process.exitCode = main(process.argv.slice(2), process);
