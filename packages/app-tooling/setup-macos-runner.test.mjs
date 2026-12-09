import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { main, REMOTE_SETUP } from './bin/setup-macos-runner.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const BIN = path.join(here, 'bin', 'setup-macos-runner.mjs');
const work = mkdtempSync(path.join(tmpdir(), 'setup-macos-runner-'));
after(() => rmSync(work, { recursive: true, force: true }));

test('REMOTE_SETUP is the package copy of the laptop side of the runner setup', () => {
  assert.equal(REMOTE_SETUP, path.join(here, 'runner', 'remote-setup.sh'));
  assert.ok(existsSync(REMOTE_SETUP));
});

test('main runs it with the arguments, the terminal and its own name, and returns its code', () => {
  const calls = [];
  const run = (command, args, options) => {
    calls.push({ command, args, options });
    return { status: 3 };
  };
  assert.equal(main(['mac', '--status'], { run, env: { PATH: '/bin' } }), 3);
  assert.deepEqual(calls, [
    {
      command: 'bash',
      args: [REMOTE_SETUP, 'mac', '--status'],
      options: { stdio: 'inherit', env: { PATH: '/bin', REMOTE_SETUP_COMMAND: 'setup-macos-runner' } },
    },
  ]);
});

test('main passes --mode and --runners on as they are', () => {
  const calls = [];
  main(['mac', 'https://github.com/example-owner', '--mode', 'tart', '--runners', '2'], {
    run: (command, args) => {
      calls.push(args);
      return { status: 0 };
    },
    env: {},
  });
  assert.deepEqual(calls, [[REMOTE_SETUP, 'mac', 'https://github.com/example-owner', '--mode', 'tart', '--runners', '2']]);
});

test('a run killed by a signal is a failure, not a pass', () => {
  assert.equal(main([], { run: () => ({ status: null, signal: 'SIGTERM' }) }), 1);
});

test('bash that cannot be started is thrown, not read as an exit code', () => {
  const error = new Error('spawn bash ENOENT');
  assert.throws(() => main([], { run: () => ({ error }) }), /ENOENT/);
});

test('as a command with no HOST it fails with the usage under its own name', () => {
  const result = spawnSync(process.execPath, [BIN], { encoding: 'utf8' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /no HOST given/);
  assert.match(result.stderr, /setup-macos-runner HOST --status/);
  assert.doesNotMatch(result.stderr, /remote-setup\.sh/);
});

test('as a command it reaches the Mac over ssh and passes on its exit status', () => {
  const bin = path.join(work, 'bin');
  const log = path.join(work, 'ssh.log');
  mkdirSync(bin, { recursive: true });
  writeFileSync(path.join(bin, 'ssh'), `#!/bin/sh\necho "$1" >> "${log}"\nexit "\${FAKE_SSH_STATUS:-0}"\n`);
  chmodSync(path.join(bin, 'ssh'), 0o755);
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}` };
  const ok = spawnSync(process.execPath, [BIN, 'mac', '--status'], { encoding: 'utf8', env });
  assert.equal(ok.status, 0, ok.stderr);
  assert.equal(readFileSync(log, 'utf8'), 'mac\n');
  const failed = spawnSync(process.execPath, [BIN, 'mac', '--status'], { encoding: 'utf8', env: { ...env, FAKE_SSH_STATUS: '255' } });
  assert.equal(failed.status, 1);
  assert.match(failed.stderr, /could not read the runners' state on mac over ssh/);
});

test('main answers --help with its usage on stdout and exit 0, before anything else', () => {
  const out = [];
  const code = main(['--help'], { log: (line) => out.push(line), run: () => assert.fail('--help ran something') });
  assert.equal(code, 0);
  assert.match(out.join(''), /^ +setup-macos-runner(?: |$)/m);
  assert.match(out.join(''), /bump the package in the app and run it again/);
  // Every flag remote-setup.sh takes is in the usage.
  for (const flag of ['--mode', '--runners', '--labels', '--name', '--group', '--vm-cpus', '--vm-memory-gb', '--yes', '--status', '--remove']) {
    assert.match(out.join(''), new RegExp(`${flag}\\b`), `${flag} is not in the usage`);
  }
});
