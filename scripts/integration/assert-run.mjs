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
//   jobs       { "<job>": "success|failure|skipped" }. A job is named by the
//              id act reports (`prepare`), or, for a job of a called workflow,
//              by the path of its act `job` field after the caller's file name
//              (`caller/called` for `<file>.yml/caller/called`).
//   artifacts  names that must be present under artifacts/.
//   github     matched against github-state.json, the fake GitHub's flat view of
//              one repository: refs {"tags/v1.2.3": sha, "heads/gh-pages":
//              sha} (no leading "refs/"), releases [{tag, name, draft,
//              prerelease, assets: ["app.aab"]}], pushes [{ref, sha}],
//              dispatches, runs, pulls, sarifs. `refs` is matched key by key;
//              every list needs each expected entry present, compared by the
//              fields it gives.
//   requests   { "<service>": N | ">=N" }. A service counts its lines;
//              `denied`, `missed` and `undeclared` count lines with that
//              outcome across services (`error` and `upstream-error` too);
//              `sink` counts the sink lines whose
//              host sink-allowed does not list. `stores`, `undeclared`,
//              `denied`, `missed`, `error`, `upstream-error` and `sink`
//              default to 0. A failed count names the requests (METHOD host
//              path, five at most).
//   "<any>" anywhere in a github expectation matches any present value.
//
// Exit: 0 every expectation held; 1 one failed; 2 a usage error or an
// expect.json or github-state.json that is missing or invalid. verdict.json is written for 0 and 1.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export const USAGE = 'usage: assert-run.mjs RUN_DIR SCENARIO_DIR';

const RESULTS = ['success', 'failure', 'skipped', 'cancelled'];
const FIELDS = ['jobs', 'artifacts', 'github', 'requests'];
// The harness's own fields: run.sh reads them (the settings, the timeout, the
// scenarios it needs, the repository), so this program accepts and ignores them.
const HARNESS_FIELDS = ['set', 'timeoutSeconds', 'needs', 'repository'];
const OUTCOME_COUNTS = ['denied', 'missed', 'undeclared', 'error', 'upstream-error'];
const DEFAULT_REQUESTS = { stores: 0, undeclared: 0, denied: 0, missed: 0, error: 0, 'upstream-error': 0, sink: 0 };
const NAMED_REQUESTS = 5;
const RECORD_HINT = 'run make test-integration ARGS=--record';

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

/**
 * Each job's result by its path after the caller's file name, and the paths
 * each job id act reports belongs to.
 */
function jobResults(runDir) {
  const results = {};
  const byId = {};
  for (const entry of readLines(path.join(runDir, 'act.jsonl'))) {
    if (typeof entry.jobResult !== 'string') continue;
    const jobPath = String(entry.job).split('/').slice(1).join('/');
    results[jobPath] = entry.jobResult;
    byId[entry.jobID] = [...(byId[entry.jobID] ?? []), jobPath];
  }
  return { results, byId };
}

/** The lines of `requests.jsonl`, as a function from a key to the entries it counts. */
function requestCounter(runDir, allowedHosts) {
  const entries = readLines(path.join(runDir, 'requests.jsonl'));
  return (key) =>
    entries.filter((entry) => {
      if (key === 'sink') return entry.service === 'sink' && !allowedHosts.includes(entry.host);
      if (OUTCOME_COUNTS.includes(key)) return entry.outcome === key;
      return entry.service === key;
    });
}

/** `METHOD host path`, distinct, five at most and how many more. */
function describeRequests(entries) {
  const distinct = [
    ...new Set(entries.map((entry) => [entry.method, entry.host ?? '(no host)', entry.path].filter(Boolean).join(' '))),
  ];
  const named = distinct.slice(0, NAMED_REQUESTS);
  if (distinct.length > NAMED_REQUESTS) named.push(`and ${distinct.length - NAMED_REQUESTS} more`);
  return named.join('; ');
}

/** Whether `count` meets a number or `>=N`. */
const meets = (expected, count) => (typeof expected === 'number' ? count === expected : count >= Number(expected.slice(2)));

/**
 * The failures of the run in `runDir` against `expect`, and what was seen.
 * `allowedHosts` are the sink hosts the scenario reaches on purpose.
 */
export function assertRun(runDir, expect, allowedHosts) {
  const failures = [];
  const { results: jobs, byId } = jobResults(runDir);
  for (const [name, expected] of Object.entries(expect.jobs)) {
    const paths = byId[name] ?? [];
    if (!(name in jobs) && paths.length > 1) {
      failures.push(`jobs.${name}: act reports this job id for ${paths.join(', ')}; name the job by its path`);
      continue;
    }
    const got = name in jobs ? jobs[name] : jobs[paths[0]];
    if (got !== expected) failures.push(`jobs.${name}: expected ${expected}, got ${got ?? 'none'}`);
  }

  const artifactsDir = path.join(runDir, 'artifacts');
  const artifacts = existsSync(artifactsDir) ? readdirSync(artifactsDir) : [];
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
        failures.push(`github.${field}[${index}]: expected ${show(entry)}, got none`);
      }
    });
  }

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
  if (expect.artifacts !== undefined && !Array.isArray(expect.artifacts)) throw bad('"artifacts" must be a list of names');
  if (expect.github !== undefined && !isObject(expect.github)) throw bad('"github" must be an object');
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
