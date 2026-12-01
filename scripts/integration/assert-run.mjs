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
//   github     matched against github-state.json: `refs` is an object (key to
//              value), `releases`, `pushes` and the other lists need each
//              expected entry present, compared by the fields it gives. A
//              string names an element equal to it or an object with that
//              `name`.
//   requests   { "<service>": N | ">=N" }. A service counts its lines;
//              `denied`, `missed` and `undeclared` count lines with that
//              outcome across services; `sink` counts the sink lines whose
//              host sink-allowed does not list. `stores`, `undeclared`,
//              `denied`, `missed` and `sink` default to 0.
//   "<any>" anywhere in a github expectation matches any present value.
//
// Exit: 0 every expectation held; 1 one failed; 2 a usage error or an
// expect.json that is missing or invalid. verdict.json is written for 0 and 1.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export const USAGE = 'usage: assert-run.mjs RUN_DIR SCENARIO_DIR';

const RESULTS = ['success', 'failure', 'skipped', 'cancelled'];
const FIELDS = ['jobs', 'artifacts', 'github', 'requests'];
const OUTCOME_COUNTS = ['denied', 'missed', 'undeclared'];
const DEFAULT_REQUESTS = { stores: 0, undeclared: 0, denied: 0, missed: 0, sink: 0 };

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const show = (value) => (value === undefined ? 'none' : JSON.stringify(value));

/** The JSON of a file, or the fallback when it is missing. */
function readJson(file, fallback) {
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : fallback;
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
  return actual === expected || (typeof expected === 'string' && isObject(actual) && actual.name === expected);
}

/** Each job's result, by the id act reports and by its path after the file name. */
function jobResults(runDir) {
  const results = {};
  for (const entry of readLines(path.join(runDir, 'act.jsonl'))) {
    if (typeof entry.jobResult !== 'string') continue;
    results[entry.jobID] = entry.jobResult;
    results[String(entry.job).split('/').slice(1).join('/')] = entry.jobResult;
  }
  return results;
}

/** The counter of `requests.jsonl`: key to how many lines it counts. */
function requestCounter(runDir, allowedHosts) {
  const entries = readLines(path.join(runDir, 'requests.jsonl'));
  return (key) =>
    entries.filter((entry) => {
      if (key === 'sink') return entry.service === 'sink' && !allowedHosts.includes(entry.host);
      if (OUTCOME_COUNTS.includes(key)) return entry.outcome === key;
      return entry.service === key;
    }).length;
}

/** Whether `count` meets a number or `>=N`. */
const meets = (expected, count) => (typeof expected === 'number' ? count === expected : count >= Number(expected.slice(2)));

/**
 * The failures of the run in `runDir` against `expect`, and what was seen.
 * `allowedHosts` are the sink hosts the scenario reaches on purpose.
 */
export function assertRun(runDir, expect, allowedHosts) {
  const failures = [];
  const jobs = jobResults(runDir);
  for (const [name, expected] of Object.entries(expect.jobs)) {
    if (jobs[name] !== expected) failures.push(`jobs.${name}: expected ${expected}, got ${jobs[name] ?? 'none'}`);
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
    requests[key] = count(key);
    if (!meets(expected, requests[key])) failures.push(`requests.${key}: expected ${expected}, got ${requests[key]}`);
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
  const unknown = Object.keys(expect).filter((key) => !FIELDS.includes(key));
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
    ? readFileSync(allowedFile, 'utf8').split('\n').filter((host) => host !== '')
    : [];
  const verdict = assertRun(runDir, expect, allowedHosts);
  writeFileSync(path.join(runDir, 'verdict.json'), `${JSON.stringify(verdict, null, 2)}\n`);
  if (verdict.ok) {
    stdout.write(`assert-run: ${runDir} passed\n`);
    return 0;
  }
  for (const failure of verdict.failures) stderr.write(`assert-run: ${failure}\n`);
  return 1;
}

if (import.meta.main) process.exitCode = main(process.argv.slice(2), process);
