#!/usr/bin/env node
// A live view of the integration harness's newest run (make watch-integration).
//
//   node scripts/integration/watch.mjs [--run DIR] [--once]
//
// Follows the newest run under .integration/ (WORKFLOWS_INTEGRATION_RUNS moves
// that directory), or the run directory given with --run, and redraws about
// once a second until every scenario has a result, or until Ctrl-C. One
// line per scenario: its name, its state (queued, running, PASS, FAIL, ERROR,
// timeout or skipped), the time since its first act log line against its limit when known, and the
// job and step it is in now (running) or the first failing job and step
// (failed). --once prints one frame and exits. Without a terminal the frames
// are plain text with no cursor movement.
//
// What it reads of a run directory (scripts/integration/run.sh writes it):
//   <scenario>/declared-jobs.json   exists for every scenario from the start (a
//                                   directory with an act.jsonl is one too)
//   <scenario>/act.jsonl            act's JSON log, one object per line
//   <scenario>/result               written when the scenario ends, one line:
//                                   STATUS SECONDS [REASON]; STATUS is 0 (passed),
//                                   1 (failed), 2 (setup error), timeout, or
//                                   skipped (a scenario that needs KVM, on a host
//                                   without it: neither passed nor failed)
//   <scenario>/limit                optional: the seconds the scenario is allowed;
//                                   without it only the elapsed time is shown
// The run is finished when every scenario has a result.
//
// Exit: 0 when no scenario failed, 1 when one failed or timed out, 2 for a
// usage error or no run found.
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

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

const DONE = ['PASS', 'FAIL', 'ERROR', 'timeout', 'skipped'];
const STATES = { 0: 'PASS', 1: 'FAIL', 2: 'ERROR', timeout: 'timeout', skipped: 'skipped' };
const REASON_WIDTH = 90;

function resultOf(file) {
  const [status, seconds, ...rest] = readText(file).trim().split(' ');
  if (!status) return null;
  const reason = rest.join(' ').replace(/ \((?:act exited|its log:).*$/, '');
  return { state: STATES[status] ?? 'FAIL', seconds: Number.parseInt(seconds, 10), reason };
}

function scan(runDir, states) {
  return scenarioNames(runDir).map((name) => {
    const dir = path.join(runDir, name);
    const state = (states.get(name) ?? { offset: 0, first: null, last: null, current: '', failure: '' });
    states.set(name, state);
    for (const line of readNewLines(path.join(dir, 'act.jsonl'), state)) absorb(state, line);
    const result = resultOf(path.join(dir, 'result'));
    const limit = Number.parseInt(readText(path.join(dir, 'limit')), 10);
    return {
      name,
      state: result ? result.state : state.first === null ? 'queued' : 'running',
      first: state.first,
      last: state.last,
      current: state.current,
      failure: state.failure,
      seconds: result?.seconds,
      reason: result?.reason ?? '',
      limit: Number.isNaN(limit) ? null : limit,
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
  const finished = rows.length > 0 && rows.every((row) => DONE.includes(row.state));
  const count = (...states) => rows.filter((row) => states.includes(row.state)).length;
  const started = runStartOf(path.basename(runDir));
  const end = finished ? Math.max(...rows.map((row) => row.last ?? 0)) || now : now;
  const elapsed = started === null ? '' : `, elapsed ${duration((end - started) / 1000)}`;
  const skipped = count('skipped') ? `, ${count('skipped')} skipped` : '';
  const lines = [
    `integration run ${path.basename(runDir)}${elapsed}: ${count('PASS')} passed, ${count('FAIL', 'ERROR', 'timeout')} failed, ${count('running')} running, ${count('queued')} queued${skipped}`,
  ];
  const width = Math.max(0, ...rows.map((row) => row.name.length));
  for (const row of rows) {
    let since = '-';
    if (row.state === 'running') since = `${Math.round((now - row.first) / 1000)}s`;
    else if (DONE.includes(row.state)) since = `${Number.isNaN(row.seconds) ? '?' : row.seconds}s`;
    if (since !== '-' && row.limit !== null) since += `/${row.limit}s`;
    let detail = '';
    if (row.state === 'running') detail = row.current;
    else if (row.state !== 'PASS' && DONE.includes(row.state)) {
      detail = [row.failure && `failed at ${row.failure}`, row.reason].filter(Boolean).join(': ');
      if (detail.length > REASON_WIDTH) detail = `${detail.slice(0, REASON_WIDTH - 3)}...`;
    }
    lines.push(`${row.name.padEnd(width)}  ${row.state.padEnd(7)}  ${since.padStart(9)}  ${detail}`.trimEnd());
  }
  if (rows.length === 0) lines.push('no scenario started yet');
  return { lines, finished, failed: count('FAIL', 'ERROR', 'timeout') > 0 };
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
