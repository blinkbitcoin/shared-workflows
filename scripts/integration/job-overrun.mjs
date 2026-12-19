#!/usr/bin/env node
// The first job in an act log that has run past its own time limit, for
// scripts/integration/run.sh to stop the scenario on: a job stuck in a loop
// that keeps printing never trips the stall check, so each job of a scenario
// may have a limit of its own (expect.json's jobTimeoutSeconds).
//
//   node scripts/integration/job-overrun.mjs ACT_LOG LIMITS NOW
//   node scripts/integration/job-overrun.mjs --check LIMITS
//
// LIMITS is a JSON file holding an object of job to whole seconds from 1. A
// job is looked up as an expect.json jobs key is: by its act jobID, then by
// its act `job` path with each segment trimmed; "*" is the limit of every job
// neither names, and a job with none has no limit of its own. A job's clock
// starts at its first line in ACT_LOG (act's --json log, one object a line,
// each with an ISO `time`) and stops at its line with a jobResult. NOW is
// seconds since the epoch.
//
// Prints "PATH SECONDS" for the job that started first of those still running
// at least their limit by NOW, or nothing; exits 0 either way. --check only
// validates LIMITS. Exit 2, naming the fault on stderr, for a usage error, a
// file it cannot read, or LIMITS that are not an object of whole seconds.
import { readFileSync } from 'node:fs';

export const USAGE = 'usage: job-overrun.mjs ACT_LOG LIMITS NOW | job-overrun.mjs --check LIMITS';

/** act's `job` field with each segment trimmed: act pads job names with spaces. */
const trimPath = (job) => job.split('/').map((segment) => segment.trim()).join('/');

/** LIMITS' text as `{ limits }`, or `{ error }` naming what is wrong. */
export function parseLimits(text) {
  let limits;
  try {
    limits = JSON.parse(text);
  } catch {
    return { error: 'jobTimeoutSeconds is not JSON' };
  }
  if (limits === null || typeof limits !== 'object' || Array.isArray(limits)) {
    return { error: 'jobTimeoutSeconds is not an object of job to seconds' };
  }
  for (const [job, seconds] of Object.entries(limits)) {
    if (!Number.isInteger(seconds) || seconds < 1) {
      return { error: `jobTimeoutSeconds.${job} is ${JSON.stringify(seconds)}, not a whole number of seconds from 1` };
    }
  }
  return { limits };
}

/** "PATH SECONDS" of the first-started job in LINES running at least its limit by NOW, or "". */
export function overrun(lines, limits, now) {
  const jobs = new Map();
  for (const text of lines) {
    let entry;
    try {
      entry = JSON.parse(text);
    } catch {
      continue;
    }
    if (typeof entry?.job !== 'string') continue;
    const time = Date.parse(entry.time) / 1000;
    if (Number.isNaN(time)) continue;
    const key = `${entry.jobID ?? ''}\n${entry.job}`;
    if (!jobs.has(key)) jobs.set(key, { id: entry.jobID, path: trimPath(entry.job), started: time, ended: false });
    if (entry.jobResult !== undefined) jobs.get(key).ended = true;
  }
  for (const job of jobs.values()) {
    if (job.ended) continue;
    const limit = limits[job.id] ?? limits[job.path] ?? limits['*'];
    if (limit !== undefined && now - job.started >= limit) return `${job.path} ${limit}`;
  }
  return '';
}

/** The whole program; returns its exit code. */
export function main(argv, { stdout, stderr }) {
  const fail = (message) => {
    stderr.write(`job-overrun: ${message}\n`);
    return 2;
  };
  const check = argv[0] === '--check';
  if (check ? argv.length !== 2 : argv.length !== 3) return fail(USAGE);
  const [logFile, limitsFile, nowText] = check ? [undefined, argv[1]] : argv;
  let limitsText;
  let logText = '';
  try {
    limitsText = readFileSync(limitsFile, 'utf8');
    if (!check) logText = readFileSync(logFile, 'utf8');
  } catch (error) {
    return fail(`could not read ${error.path}`);
  }
  const { limits, error } = parseLimits(limitsText);
  if (error) return fail(error);
  if (check) return 0;
  const now = Number(nowText);
  if (nowText === '' || !Number.isFinite(now)) return fail(`NOW is ${nowText}, not seconds since the epoch`);
  const job = overrun(logText.split('\n'), limits, now);
  if (job !== '') stdout.write(`${job}\n`);
  return 0;
}

if (import.meta.main) process.exitCode = main(process.argv.slice(2), process);
