// scripts/integration/watch.mjs against run directories built in a temporary directory.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { main } from '../scripts/integration/watch.mjs';

const SCRIPT = fileURLToPath(new URL('../scripts/integration/watch.mjs', import.meta.url));
const RUN = '20261201T100000Z';
const START = Date.parse('2026-12-01T10:00:00Z');

function workspace(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'watch-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

// result is the line run.sh writes when a cell ends: STATUS SECONDS [REASON].
function scenario(runDir, name, { lines, result, limit } = {}) {
  const dir = path.join(runDir, name);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'declared-jobs.json'), '[]');
  if (lines) fs.writeFileSync(path.join(dir, 'act.jsonl'), `${lines.join('\n')}\n`);
  if (result !== undefined) fs.writeFileSync(path.join(dir, 'result'), `${result}\n`);
  if (limit) fs.writeFileSync(path.join(dir, 'limit'), `${limit}\n`);
  return dir;
}

const at = (seconds) => new Date(START + seconds * 1000).toISOString();
const step = (seconds, jobID, name, extra = {}) => JSON.stringify({ time: at(seconds), jobID, step: name, ...extra });

function io(root, { tty = false, now = START + 60_000, interrupted = () => false, sleep = async () => {}, env = {} } = {}) {
  const out = [];
  const err = [];
  return {
    out,
    err,
    stdout: { isTTY: tty, write: (text) => out.push(text) },
    stderr: { write: (text) => err.push(text) },
    env,
    cwd: root,
    now: () => now,
    interrupted,
    sleep,
  };
}

function makeRun(root, name = RUN) {
  const runDir = path.join(root, '.integration', name);
  fs.mkdirSync(runDir, { recursive: true });
  return runDir;
}

test('one frame shows queued, running, passed, failed and timed-out scenarios', async (t) => {
  const root = workspace(t);
  const runDir = makeRun(root);
  scenario(runDir, 'a-queued');
  scenario(runDir, 'b-running', { lines: [step(5, 'build', 'Set up job'), step(20, 'build', 'Install'), JSON.stringify({ time: at(21), msg: 'no step here' })], limit: 1200 });
  scenario(runDir, 'c-passed', { lines: [step(1, 'prepare', 'Main'), JSON.stringify({ time: at(40), jobID: 'prepare', jobResult: 'success' })], result: '0 39', limit: 300 });
  scenario(runDir, 'd-failed', {
    lines: [step(2, 'check', 'Lint'), step(10, 'check', 'Test', { stepResult: 'failure' }), step(12, 'check', 'After', { stepResult: 'failure' })],
    result: '1 10 the app-tooling job never ran; a request nothing served (act exited 1, its log: /integration/out/act.jsonl)',
  });
  scenario(runDir, 'e-timeout', { lines: [step(0, 'e2e', 'Boot')], result: 'timeout 5 timeout: act still running after 5s, its container stopped (its log: /integration/out/act.jsonl)', limit: 5 });
  scenario(runDir, 'g-error', { result: '2 4 could not start the fakes' });
  scenario(runDir, 'f-jobfail', { lines: [JSON.stringify({ time: at(3), job: 'wf/x', jobResult: 'failure', msg: 'boom' })], result: '1 3' });
  const fake = io(root, { env: { WORKFLOWS_INTEGRATION_RUNS: path.join(root, '.integration') } });
  const code = await main(['--once'], fake);
  assert.equal(code, 1);
  const frame = fake.out.join('');
  assert.match(frame, /^integration run 20261201T100000Z, elapsed 1m00s: 1 passed, 4 failed, 1 running, 1 queued\n/);
  assert.match(frame, /a-queued +queued +- *\n/);
  assert.match(frame, /b-running +running +55s\/1200s +build \/ Install\n/);
  assert.match(frame, /c-passed +PASS +39s\/300s\n/);
  assert.match(frame, /d-failed +FAIL +10s +failed at check \/ Test: the app-tooling job never ran; a request nothing served\n/);
  assert.match(frame, /e-timeout +timeout +5s\/5s +timeout: act still running after 5s, its container stopped\n/);
  assert.match(frame, /g-error +ERROR +4s +could not start the fakes\n/);
  assert.match(frame, /f-jobfail +FAIL +3s +failed at wf\/x \/ boom\n/);
  assert.doesNotMatch(frame, /\x1b/);
});

test('a failed scenario without a step or a reason has no detail, and a half-written result is not yet a result', async (t) => {
  const root = workspace(t);
  const runDir = makeRun(root);
  scenario(runDir, 'bare', { lines: [JSON.stringify({ time: at(1), msg: 'x' })], result: '1 1' });
  scenario(runDir, 'half', { lines: [step(1, 'j', 's')], result: '' });
  scenario(runDir, 'strange', { result: '7 soon' });
  const fake = io(root);
  assert.equal(await main(['--once'], fake), 1);
  const frame = fake.out.join('');
  assert.match(frame, /bare +FAIL +1s\n/);
  assert.match(frame, /half +running +59s +j \/ s\n/);
  assert.match(frame, /strange +FAIL +\?s\n/);
});

test('all scenarios passed exits 0 and stops without --once', async (t) => {
  const root = workspace(t);
  const runDir = makeRun(root);
  scenario(runDir, 'one', { lines: [step(0, 'a', 'b'), step(30, 'a', 'c')], result: '0 30' });
  const fake = io(root, { sleep: async () => assert.fail('must not sleep once finished') });
  assert.equal(await main([], fake), 0);
  assert.match(fake.out.join(''), /elapsed 30s: 1 passed, 0 failed, 0 running, 0 queued/);
});

test('it follows a run as it grows, reading only what was added, and ignores a truncated last line', async (t) => {
  const root = workspace(t);
  const runDir = makeRun(root);
  const dir = scenario(runDir, 'grow');
  fs.writeFileSync(path.join(dir, 'act.jsonl'), `${step(0, 'a', 'first')}\n{"time": "2026-12-01T10:00:09Z", "jobID": "a", "ste`);
  scenario(runDir, 'wait');
  let now = START + 10_000;
  const sleeps = [];
  const fake = io(root, {
    now,
    sleep: async (milliseconds) => {
      sleeps.push(milliseconds);
      now += 1000;
      fake.now = () => now;
      const log = path.join(dir, 'act.jsonl');
      if (sleeps.length === 1) fs.appendFileSync(log, 'p":"second"}\n');
      if (sleeps.length === 2) fs.writeFileSync(path.join(dir, 'result'), '0 11\n');
      if (sleeps.length === 3) {
        fs.writeFileSync(path.join(runDir, 'wait', 'act.jsonl'), `${step(11, 'w', 'go')}\n`);
        fs.writeFileSync(path.join(runDir, 'wait', 'result'), '0 1\n');
      }
    },
  });
  assert.equal(await main([], fake), 0);
  assert.deepEqual(sleeps, [1000, 1000, 1000]);
  const frames = fake.out;
  assert.equal(frames.length, 4);
  assert.match(frames[0], /grow +running +10s +a \/ first\n/);
  assert.match(frames[1], /grow +running +11s +a \/ second\n/);
  assert.match(frames[3], /2 passed, 0 failed, 0 running, 0 queued/);
});

test('Ctrl-C ends the loop with the exit code the frame earned', async (t) => {
  const root = workspace(t);
  const runDir = makeRun(root);
  scenario(runDir, 'busy', { lines: [step(0, 'a', 'b')] });
  let flag = false;
  const fake = io(root, { interrupted: () => flag, sleep: async () => { flag = true; } });
  assert.equal(await main([], fake), 0);
  assert.equal(fake.out.length, 2);
});

test('a terminal gets cursor movement and no scrolling frames', async (t) => {
  const root = workspace(t);
  scenario(makeRun(root), 'one', { lines: [step(0, 'a', 'b')] });
  const fake = io(root, { tty: true });
  assert.equal(await main(['--once'], fake), 0);
  const frame = fake.out.join('');
  assert.ok(frame.startsWith('\x1b[H'), 'moves to the top first');
  assert.ok(frame.endsWith('\x1b[J'), 'clears what is left below');
  assert.match(frame, /integration run [^\n]*\x1b\[K\n/);
});

test('a run with no scenario yet says so, and a run named oddly has no elapsed time', async (t) => {
  const root = workspace(t);
  const runDir = path.join(root, 'custom-run');
  fs.mkdirSync(path.join(runDir, 'fakes'), { recursive: true });
  fs.writeFileSync(path.join(runDir, 'stray-file'), '');
  const fake = io(root);
  assert.equal(await main(['--run', 'custom-run', '--once'], fake), 0);
  assert.equal(fake.out.join(''), 'integration run custom-run: 0 passed, 0 failed, 0 running, 0 queued\nno scenario started yet\n');
});

test('--run picks a run, and the newest of several is the default', async (t) => {
  const root = workspace(t);
  scenario(makeRun(root, '20261201T090000Z'), 'old', { lines: [step(0, 'a', 'b')] });
  scenario(makeRun(root, '20261201T110000Z'), 'new', { lines: [step(0, 'a', 'b')] });
  fs.writeFileSync(path.join(root, '.integration', '20261201T120000Z'), 'a file, not a run');
  fs.mkdirSync(path.join(root, '.integration', 'not-a-run'));
  const newest = io(root);
  await main(['--once'], newest);
  assert.match(newest.out.join(''), /20261201T110000Z[^\n]*\nnew /);
  const chosen = io(root);
  await main(['--run', path.join(root, '.integration', '20261201T090000Z'), '--once'], chosen);
  assert.match(chosen.out.join(''), /20261201T090000Z[^\n]*\nold /);
});

test('no run found, a missing --run directory and bad flags exit 2 with a message', async (t) => {
  const root = workspace(t);
  const none = io(root);
  assert.equal(await main(['--once'], none), 2);
  assert.match(none.err.join(''), /no integration run found: start one with `make test-integration`/);
  fs.mkdirSync(path.join(root, '.integration'));
  const empty = io(root);
  assert.equal(await main([], empty), 2);
  const missing = io(root);
  assert.equal(await main(['--run', 'nope'], missing), 2);
  assert.match(missing.err.join(''), /nope does not exist\n.*make test-integration/);
  const unknown = io(root);
  assert.equal(await main(['--bogus'], unknown), 2);
  assert.match(unknown.err.join(''), /unknown argument --bogus\nusage: /);
  const bare = io(root);
  assert.equal(await main(['--run'], bare), 2);
  assert.match(bare.err.join(''), /--run needs a run directory/);
  for (const flag of ['--help', '-h']) {
    const help = io(root);
    assert.equal(await main([flag], help), 0);
    assert.match(help.out.join(''), /^usage: /);
  }
});

test('as a program: --once prints a frame and the exit status follows the verdicts', (t) => {
  const root = workspace(t);
  const runDir = makeRun(root);
  scenario(runDir, 'one', { lines: [step(0, 'a', 'b')], result: '1 2' });
  const result = spawnSync(process.execPath, [SCRIPT, '--once'], { cwd: root, encoding: 'utf8', env: { ...process.env, WORKFLOWS_INTEGRATION_RUNS: '' } });
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stdout, /one +FAIL/);
  const none = spawnSync(process.execPath, [SCRIPT, '--once'], { cwd: workspace(t), encoding: 'utf8', env: { ...process.env, WORKFLOWS_INTEGRATION_RUNS: '' } });
  assert.equal(none.status, 2);
});

test('odd log lines are read as far as they go', async (t) => {
  const root = workspace(t);
  const runDir = makeRun(root);
  scenario(runDir, 'odd', {
    lines: [
      'not json at all',
      JSON.stringify({ msg: 'no time' }),
      JSON.stringify({ time: at(1), step: 'Lonely', stepResult: 'failure' }),
      JSON.stringify({ time: at(2), job: 'wf/j', stepResult: 'failure', step: 'Named' }),
      JSON.stringify({ time: at(3), jobResult: 'failure' }),
    ],
    result: '1 2',
  });
  scenario(runDir, 'mute', { lines: [JSON.stringify({ time: at(1), jobResult: 'failure' })], result: '1 1' });
  scenario(runDir, 'noted', { lines: [JSON.stringify({ time: at(1), step: 'S' })], result: '1 5 a very long reason ' + 'x'.repeat(120) });
  const fake = io(root);
  assert.equal(await main(['--once'], fake), 1);
  const frame = fake.out.join('');
  assert.match(frame, /odd +FAIL +2s +failed at \? \/ Lonely\n/);
  assert.match(frame, /mute +FAIL +1s +failed at \? \/ job\n/);
  assert.match(frame, /noted +FAIL +5s +a very long reason x+\.\.\.\n/);
});

test('as a program, Ctrl-C ends a watch of an unfinished run', async (t) => {
  const root = workspace(t);
  scenario(makeRun(root), 'slow', { lines: [step(0, 'a', 'b')] });
  const child = (await import('node:child_process')).spawn(process.execPath, [SCRIPT], { cwd: root, env: { ...process.env, WORKFLOWS_INTEGRATION_RUNS: '' } });
  let output = '';
  let sent = false;
  child.stdout.on('data', (chunk) => {
    output += chunk;
    if (!sent && output.includes('slow')) {
      sent = true;
      child.kill('SIGINT');
    }
  });
  const [status, signal] = await new Promise((resolve) => child.on('close', (...args) => resolve(args)));
  assert.equal(status, 0, `signal ${signal}: ${output}`);
  assert.match(output, /slow +running/);
});

test('a scenario with a result and no log at all shows its result', async (t) => {
  const root = workspace(t);
  scenario(makeRun(root), 'silent', { result: '0 4' });
  const fake = io(root, { now: START + 90_000 });
  assert.equal(await main(['--once'], fake), 0);
  assert.match(fake.out.join(''), /elapsed 1m30s: 1 passed[^\n]*\nsilent +PASS +4s\n/);
});

test('a log with only half a line is still queued, and a result of timeout is a timeout', async (t) => {
  const root = workspace(t);
  const runDir = makeRun(root);
  const half = scenario(runDir, 'half');
  fs.writeFileSync(path.join(half, 'act.jsonl'), '{"time": "2026-12-01T10:00:');
  scenario(runDir, 'late', { result: 'timeout 300 timeout: act still running after 300s' });
  const fake = io(root);
  assert.equal(await main(['--once'], fake), 1);
  assert.match(fake.out.join(''), /half +queued +-\nlate +timeout +300s +timeout: act still running after 300s\n/);
});

test('a directory with only an act.jsonl is a scenario too', async (t) => {
  const root = workspace(t);
  const dir = path.join(makeRun(root), 'old');
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'act.jsonl'), `${step(0, 'a', 'b')}\n`);
  const fake = io(root);
  assert.equal(await main(['--once'], fake), 0);
  assert.match(fake.out.join(''), /old +running/);
});

test('a skipped scenario has ended, neither passed nor failed, and the header counts it', async (t) => {
  const root = workspace(t);
  const runDir = makeRun(root);
  scenario(runDir, 'emulator', { result: 'skipped 0 needs KVM (absent on this host)' });
  scenario(runDir, 'hello', { lines: [step(0, 'a', 'b'), step(5, 'a', 'c')], result: '0 5' });
  const fake = io(root);
  assert.equal(await main([], fake), 0);
  const frame = fake.out.join('');
  assert.match(frame, /: 1 passed, 0 failed, 0 running, 0 queued, 1 skipped\n/);
  assert.match(frame, /emulator +skipped +0s +needs KVM \(absent on this host\)\n/);
});
