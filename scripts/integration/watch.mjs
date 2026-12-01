#!/usr/bin/env node
// A live view of the integration harness's newest run (make watch-integration).
//
//   node scripts/integration/watch.mjs [--run DIR] [--once]
//
// Follows the newest run under .integration/ (WORKFLOWS_INTEGRATION_RUNS moves
// that directory), or the run directory given with --run, and redraws about
// once a second until every scenario has a verdict.json, or until Ctrl-C. One
// line per scenario: its name, its state (queued, running, PASS, FAIL or
// timeout), the time since its first act log line against its ceiling, and the
// job and step it is in now (running) or the first failing job and step
// (failed). --once prints one frame and exits. Without a terminal the frames
// are plain text with no cursor movement.
//
// What it reads of a run directory (scripts/integration/run.sh writes it):
//   <scenario>/declared-jobs.json   exists for every scenario from the start (a
//                                   directory with an act.jsonl is one too)
//   <scenario>/act.jsonl            act's JSON log, one object per line
//   <scenario>/verdict.json         written once the scenario ends:
//                                   { "status": "pass" | "fail" | "timeout",
//                                     "ceilingSeconds": 300 } (ceilingSeconds optional)
//   <scenario>/ceiling-seconds      the ceiling when verdict.json is not there yet
// A scenario's ceiling is 300 seconds when none of those says otherwise.
//
// Exit: 0 when no scenario failed, 1 when one failed or timed out, 2 for a
// usage error or no run found.
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const DEFAULT_CEILING_SECONDS = 300;
const REFRESH_MILLISECONDS = 1000;
const RUN_NAME = /^\d{8}T\d{6}Z$/;
const USAGE = 'usage: watch.mjs [--run DIR] [--once]';
const NO_RUN = 'no integration run found: start one with `make test-integration`';

function parseArguments(argv) {
  const options = { run: '', once: false, help: false };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === '--once') options.once = true;
    else if (argument === '--help' || argument === '-h') options.help = true;
    else if (argument === '--run') {
      index += 1;
      if (index >= argv.length) return { error: '--run needs a run directory' };
      options.run = argv[index];
    } else return { error: `unknown argument ${argument}` };
  }
  return options;
}

function newestRun(runsDir) {
  let names;
  try {
    names = fs.readdirSync(runsDir);
  } catch {
    return '';
  }
  const runs = names
    .filter((name) => RUN_NAME.test(name) && fs.statSync(path.join(runsDir, name)).isDirectory())
    .sort();
  return runs.length ? path.join(runsDir, runs.at(-1)) : '';
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function scenarioNames(runDir) {
  return fs
    .readdirSync(runDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && ['declared-jobs.json', 'act.jsonl'].some((marker) => fs.existsSync(path.join(runDir, entry.name, marker))))
    .map((entry) => entry.name)
    .sort();
}

// Reads the complete lines act.jsonl gained since the last call. The offset
// moves only past a newline, so a line still being written is read whole later.
function readNewLines(file, state) {
  let descriptor;
  try {
    descriptor = fs.openSync(file, 'r');
  } catch {
    return [];
  }
  try {
    const size = fs.fstatSync(descriptor).size;
    if (size <= state.offset) return [];
    const buffer = Buffer.alloc(size - state.offset);
    fs.readSync(descriptor, buffer, 0, buffer.length, state.offset);
    const end = buffer.lastIndexOf(10);
    if (end < 0) return [];
    state.offset += end + 1;
    return buffer.subarray(0, end).toString('utf8').split('\n');
  } finally {
    fs.closeSync(descriptor);
  }
}

function absorb(state, line) {
  let entry;
  try {
    entry = JSON.parse(line);
  } catch {
    return;
  }
  const at = Date.parse(entry.time);
  if (Number.isNaN(at)) return;
  state.first ??= at;
  state.last = at;
  if (entry.step) state.current = `${entry.jobID ?? entry.job ?? '?'} / ${entry.step}`;
  if (!state.failure && (entry.stepResult === 'failure' || entry.jobResult === 'failure')) {
    state.failure = `${entry.jobID ?? entry.job ?? '?'} / ${entry.step ?? entry.msg ?? 'job'}`;
  }
}

function verdictOf(file) {
  const verdict = readJson(file);
  if (!verdict) return null;
  const word = String(verdict.status ?? verdict.result ?? '').toLowerCase();
  let state = 'FAIL';
  if (verdict.timedOut === true || word.includes('time')) state = 'timeout';
  else if (['pass', 'passed', 'success', 'ok'].includes(word)) state = 'PASS';
  return { state, ceiling: verdict.ceilingSeconds };
}

function scan(runDir, states) {
  return scenarioNames(runDir).map((name) => {
    const dir = path.join(runDir, name);
    const state = (states.get(name) ?? { offset: 0, first: null, last: null, current: '', failure: '' });
    states.set(name, state);
    for (const line of readNewLines(path.join(dir, 'act.jsonl'), state)) absorb(state, line);
    const verdict = verdictOf(path.join(dir, 'verdict.json'));
    const fileCeiling = Number.parseInt(readText(path.join(dir, 'ceiling-seconds')), 10);
    return {
      name,
      state: verdict ? verdict.state : state.first === null ? 'queued' : 'running',
      first: state.first,
      last: state.last,
      current: state.current,
      failure: state.failure,
      ceiling: verdict?.ceiling ?? (Number.isNaN(fileCeiling) ? DEFAULT_CEILING_SECONDS : fileCeiling),
    };
  });
}

function readText(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}

function runStartOf(runName) {
  const [, year, month, day, hour, minute, second] = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(runName) ?? [];
  return year ? Date.parse(`${year}-${month}-${day}T${hour}:${minute}:${second}Z`) : null;
}

function duration(seconds) {
  const whole = Math.max(0, Math.round(seconds));
  return whole >= 60 ? `${Math.floor(whole / 60)}m${String(whole % 60).padStart(2, '0')}s` : `${whole}s`;
}

function frame(runDir, rows, now) {
  const finished = rows.length > 0 && rows.every((row) => ['PASS', 'FAIL', 'timeout'].includes(row.state));
  const count = (...states) => rows.filter((row) => states.includes(row.state)).length;
  const started = runStartOf(path.basename(runDir));
  const end = finished ? Math.max(...rows.map((row) => row.last ?? 0)) || now : now;
  const elapsed = started === null ? '' : `, elapsed ${duration((end - started) / 1000)}`;
  const lines = [
    `integration run ${path.basename(runDir)}${elapsed}: ${count('PASS')} passed, ${count('FAIL', 'timeout')} failed, ${count('running')} running, ${count('queued')} queued`,
  ];
  const width = Math.max(0, ...rows.map((row) => row.name.length));
  for (const row of rows) {
    const done = ['PASS', 'FAIL', 'timeout'].includes(row.state);
    const since = row.first === null ? '-' : `${Math.round(((done ? row.last : now) - row.first) / 1000)}s/${row.ceiling}s`;
    let detail = '';
    if (row.state === 'running') detail = row.current;
    else if (row.state === 'FAIL' || row.state === 'timeout') detail = row.failure ? `failed at ${row.failure}` : row.current ? `stopped at ${row.current}` : '';
    lines.push(`${row.name.padEnd(width)}  ${row.state.padEnd(7)}  ${since.padStart(9)}  ${detail}`.trimEnd());
  }
  if (rows.length === 0) lines.push('no scenario started yet');
  return { lines, finished, failed: count('FAIL', 'timeout') > 0 };
}

export async function main(argv, io) {
  const options = parseArguments(argv);
  if (options.error) {
    io.stderr.write(`watch-integration: ${options.error}\n${USAGE}\n`);
    return 2;
  }
  if (options.help) {
    io.stdout.write(`${USAGE}\n`);
    return 0;
  }
  const runsDir = io.env.WORKFLOWS_INTEGRATION_RUNS || path.join(io.cwd, '.integration');
  const runDir = options.run ? path.resolve(io.cwd, options.run) : newestRun(runsDir);
  if (!runDir || !fs.existsSync(runDir)) {
    io.stderr.write(`watch-integration: ${options.run ? `${options.run} does not exist` : NO_RUN}\n${options.run ? `${NO_RUN}\n` : ''}`);
    return 2;
  }
  const states = new Map();
  for (;;) {
    const { lines, finished, failed } = frame(runDir, scan(runDir, states), io.now());
    const text = lines.join('\n');
    if (io.stdout.isTTY) io.stdout.write(`\x1b[H${lines.map((line) => `${line}\x1b[K`).join('\n')}\n\x1b[J`);
    else io.stdout.write(`${text}\n`);
    if (options.once || finished || io.interrupted()) return failed ? 1 : 0;
    await io.sleep(REFRESH_MILLISECONDS);
  }
}

if (import.meta.main) {
  let interrupted = false;
  process.on('SIGINT', () => {
    interrupted = true;
  });
  process.exitCode = await main(process.argv.slice(2), {
    stdout: process.stdout,
    stderr: process.stderr,
    env: process.env,
    cwd: process.cwd(),
    now: () => Date.now(),
    interrupted: () => interrupted,
    sleep: (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)),
  });
}
