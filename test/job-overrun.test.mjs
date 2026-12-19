// scripts/integration/job-overrun.mjs: the first job in an act log that has
// run past its own time limit, for run.sh to stop the scenario on.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { USAGE, main, overrun, parseLimits } from '../scripts/integration/job-overrun.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = path.join(ROOT, 'scripts/integration/job-overrun.mjs');

const scratch = mkdtempSync(path.join(tmpdir(), 'job-overrun-'));
after(() => rmSync(scratch, { recursive: true, force: true }));

function sink() {
  return { text: '', write(chunk) { this.text += chunk; } };
}

/** Seconds since the epoch of an ISO time, as run.sh passes NOW. */
const at = (iso) => Date.parse(iso) / 1000;

/** One act --json line. */
const line = (time, fields) => JSON.stringify({ level: 'info', time, ...fields });

const BUILD = { job: 'caller/Build Android /Build', jobID: 'build' };
const PREPARE = { job: ' caller/Prepare', jobID: 'prepare' };

function actLog(name, lines) {
  const file = path.join(scratch, name);
  writeFileSync(file, `${lines.join('\n')}\n`);
  return file;
}

test('a job still running past its own limit is named, with that limit; one within it, or finished, is not', () => {
  const lines = [
    line('2026-12-18T10:00:00Z', { ...PREPARE, msg: 'start' }),
    line('2026-12-18T10:01:00Z', { ...PREPARE, jobResult: 'success' }),
    line('2026-12-18T10:01:00Z', { ...BUILD, msg: '> Task :app:compile' }),
    line('2026-12-18T10:05:00Z', { ...BUILD, msg: 'retrying' }),
  ];
  const limits = { build: 600, prepare: 30 };
  assert.equal(overrun(lines, limits, at('2026-12-18T10:10:59Z')), '');
  assert.equal(overrun(lines, limits, at('2026-12-18T10:11:00Z')), 'caller/Build Android/Build 600');
});

test('a limit is found by jobID, then by the trimmed act path, then under "*"; a job none names has no limit', () => {
  const lines = [line('2026-12-18T10:00:00Z', { ...BUILD, msg: 'x' })];
  const late = at('2026-12-18T11:00:00Z');
  assert.equal(overrun(lines, { 'caller/Build Android/Build': 100 }, late), 'caller/Build Android/Build 100');
  assert.equal(overrun(lines, { '*': 200 }, late), 'caller/Build Android/Build 200');
  assert.equal(overrun(lines, { build: 4000, '*': 1 }, late), '');
  assert.equal(overrun(lines, { other: 1 }, late), '');
  // A line with no jobID is found by its path alone.
  const bare = [line('2026-12-18T10:00:00Z', { job: 'caller/Lint', msg: 'x' })];
  assert.equal(overrun(bare, { 'caller/Lint': 100 }, late), 'caller/Lint 100');
});

test('the clock of a job starts at its first line, and a line that is not a job line is skipped', () => {
  const lines = [
    'not json at all',
    line('2026-12-18T10:00:00Z', { msg: 'act starting' }),
    JSON.stringify({ job: 'no time', jobID: 'x' }),
    line('not a time', { ...BUILD }),
    line('2026-12-18T10:30:00Z', { ...BUILD, msg: 'first' }),
    '',
  ];
  assert.equal(overrun(lines, { build: 600, x: 1 }, at('2026-12-18T10:39:59Z')), '');
  assert.equal(overrun(lines, { build: 600 }, at('2026-12-18T10:40:00Z')), 'caller/Build Android/Build 600');
});

test('of two jobs past their limits, the one that started first is named', () => {
  const lines = [
    line('2026-12-18T10:00:00Z', { ...PREPARE, msg: 'a' }),
    line('2026-12-18T10:00:30Z', { ...BUILD, msg: 'b' }),
  ];
  assert.equal(overrun(lines, { '*': 10 }, at('2026-12-18T11:00:00Z')), 'caller/Prepare 10');
});

test('parseLimits takes an object of whole seconds from 1, and names what is wrong otherwise', () => {
  assert.deepEqual(parseLimits('{"build": 600, "*": 300}'), { limits: { build: 600, '*': 300 } });
  assert.deepEqual(parseLimits('{}'), { limits: {} });
  assert.match(parseLimits('[1]').error, /jobTimeoutSeconds is not an object of job to seconds/);
  assert.match(parseLimits('null').error, /jobTimeoutSeconds is not an object of job to seconds/);
  assert.match(parseLimits('{"build": 0}').error, /jobTimeoutSeconds\.build is 0, not a whole number of seconds from 1/);
  assert.match(parseLimits('{"build": 1.5}').error, /jobTimeoutSeconds\.build is 1\.5/);
  assert.match(parseLimits('{"build": "600"}').error, /jobTimeoutSeconds\.build is "600"/);
  assert.match(parseLimits('{').error, /jobTimeoutSeconds is not JSON/);
});

test('main prints the overrun job and its limit, nothing when there is none, and exits 0 either way', () => {
  const log = actLog('one.jsonl', [line('2026-12-18T10:00:00Z', { ...BUILD, msg: 'x' })]);
  const limits = path.join(scratch, 'limits.json');
  writeFileSync(limits, '{"build": 60}');
  let stdout = sink();
  assert.equal(main([log, limits, String(at('2026-12-18T10:01:00Z'))], { stdout, stderr: sink() }), 0);
  assert.equal(stdout.text, 'caller/Build Android/Build 60\n');
  stdout = sink();
  assert.equal(main([log, limits, String(at('2026-12-18T10:00:59Z'))], { stdout, stderr: sink() }), 0);
  assert.equal(stdout.text, '');
});

test('main --check validates a limits file alone: 0 when sound, 2 naming the fault otherwise', () => {
  const good = path.join(scratch, 'good.json');
  writeFileSync(good, '{"*": 300}');
  const bad = path.join(scratch, 'bad.json');
  writeFileSync(bad, '{"build": -1}');
  assert.equal(main(['--check', good], { stdout: sink(), stderr: sink() }), 0);
  const stderr = sink();
  assert.equal(main(['--check', bad], { stdout: sink(), stderr }), 2);
  assert.match(stderr.text, /^job-overrun: jobTimeoutSeconds\.build is -1, not a whole number of seconds from 1\n$/);
});

test('main exits 2 on a wrong argument count, a NOW that is not a number, an unreadable file or bad limits', () => {
  const log = actLog('two.jsonl', []);
  const limits = path.join(scratch, 'limits2.json');
  writeFileSync(limits, '{}');
  const bad = path.join(scratch, 'bad2.json');
  writeFileSync(bad, '[]');
  const cases = [
    [[], USAGE],
    [['--check'], USAGE],
    [[log, limits], USAGE],
    [[log, limits, 'soon'], 'NOW is soon, not seconds since the epoch'],
    [[path.join(scratch, 'missing'), limits, '1'], 'could not read'],
    [[log, path.join(scratch, 'missing'), '1'], 'could not read'],
    [[log, bad, '1'], 'jobTimeoutSeconds is not an object'],
  ];
  for (const [argv, message] of cases) {
    const stderr = sink();
    assert.equal(main(argv, { stdout: sink(), stderr }), 2, argv.join(' '));
    assert.ok(stderr.text.includes(message), `${argv.join(' ')}: ${stderr.text}`);
  }
});

test('run as a program, it prints the overrun job and exits 0', () => {
  const log = actLog('three.jsonl', [line('2026-12-18T10:00:00Z', { ...PREPARE, msg: 'x' })]);
  const limits = path.join(scratch, 'limits3.json');
  writeFileSync(limits, '{"prepare": 5}');
  const out = execFileSync(process.execPath, [SCRIPT, log, limits, String(at('2026-12-18T10:00:05Z'))], { encoding: 'utf8' });
  assert.equal(out, 'caller/Prepare 5\n');
});
