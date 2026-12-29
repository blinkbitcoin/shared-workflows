import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { main, REMOTE_SETUP } from '../../src/bin/setup-linux-runner.mts';

const here = path.join(import.meta.dirname, '..', '..');
const BIN = path.join(here, 'src', 'bin', 'setup-linux-runner.mts');
const work = mkdtempSync(path.join(tmpdir(), 'setup-linux-runner-'));
after(() => rmSync(work, { recursive: true, force: true }));

test('REMOTE_SETUP is the package copy of the laptop side of the runner setup', () => {
  assert.equal(REMOTE_SETUP, path.join(here, 'runner', 'remote-setup.sh'));
  assert.ok(existsSync(REMOTE_SETUP));
});

test('main runs it with the arguments, the terminal, its own name and the Linux platform, and returns its code', () => {
  const calls: unknown[] = [];
  const run = (command: string, args: string[], options: unknown) => {
    calls.push({ command, args, options });
    return { status: 3 };
  };
  // A REMOTE_SETUP_PLATFORM left in the environment never turns it into another platform's setup.
  assert.equal(main(['box', '--status'], { run, env: { PATH: '/bin', REMOTE_SETUP_PLATFORM: 'macos' } }), 3);
  assert.deepEqual(calls, [
    {
      command: 'bash',
      args: [REMOTE_SETUP, 'box', '--status'],
      options: {
        stdio: 'inherit',
        env: { PATH: '/bin', REMOTE_SETUP_COMMAND: 'setup-linux-runner', REMOTE_SETUP_PLATFORM: 'linux' },
      },
    },
  ]);
});

test('main passes --mode and --runners on as they are', () => {
  const calls: string[][] = [];
  main(['box', 'https://github.com/example-owner', '--mode', 'host', '--runners', '2'], {
    run: (_command: string, args: string[]) => {
      calls.push(args);
      return { status: 0 };
    },
    env: {},
  });
  assert.deepEqual(calls, [
    [REMOTE_SETUP, 'box', 'https://github.com/example-owner', '--mode', 'host', '--runners', '2'],
  ]);
});

test('a run killed by a signal is a failure, not a pass', () => {
  assert.equal(main([], { run: () => ({ status: null, signal: 'SIGTERM' }) }), 1);
});

test('bash that cannot be started is thrown, not read as an exit code', () => {
  const error = new Error('spawn bash ENOENT');
  assert.throws(() => main([], { run: () => ({ status: null, error }) }), /ENOENT/);
});

test('as a command with no HOST it fails with the usage under its own name', () => {
  const result = spawnSync(process.execPath, [BIN], { encoding: 'utf8' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /no HOST given/);
  assert.match(result.stderr, /setup-linux-runner HOST --status/);
  assert.doesNotMatch(result.stderr, /remote-setup\.sh/);
});

test('as a command it reaches the machine over ssh and passes on its exit status', () => {
  const bin = path.join(work, 'bin');
  const log = path.join(work, 'ssh.log');
  mkdirSync(bin, { recursive: true });
  writeFileSync(path.join(bin, 'ssh'), `#!/bin/sh\necho "$1" >> "${log}"\nexit "\${FAKE_SSH_STATUS:-0}"\n`);
  chmodSync(path.join(bin, 'ssh'), 0o755);
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}` };
  const ok = spawnSync(process.execPath, [BIN, 'box', '--status'], { encoding: 'utf8', env });
  assert.equal(ok.status, 0, ok.stderr);
  assert.equal(readFileSync(log, 'utf8'), 'box\n');
  const failed = spawnSync(process.execPath, [BIN, 'box', '--status'], {
    encoding: 'utf8',
    env: { ...env, FAKE_SSH_STATUS: '255' },
  });
  assert.equal(failed.status, 1);
  assert.match(failed.stderr, /could not read the runners' state on box over ssh/);
});

// The installed package is what reaches the machine: runner/, lib/ and setup/ side
// by side, each kept by package.json `files`, or the setup there finds no
// lib/common.sh and no setup/ scripts.
test('as a command it ships runner/, lib/ and setup/ from the package, each of them in its files', () => {
  const bin = path.join(work, 'ship-bin');
  const shipped = path.join(work, 'shipped.tar.gz');
  mkdirSync(bin, { recursive: true });
  // ssh answers the facts as a new Linux machine would (its operating system and nothing
  // set up) and fails the unpack, which ends the run once the tarball is
  // shipped; scp keeps the tarball.
  writeFileSync(
    path.join(bin, 'ssh'),
    '#!/bin/sh\ncat > /dev/null\ncase "$*" in *" facts "*) printf "platform=Linux\\narch=x86_64\\nkvm=ok\\n"; exit 0 ;; esac\nexit 1\n',
  );
  writeFileSync(path.join(bin, 'scp'), `#!/bin/sh\ncp "$2" "${shipped}"\n`);
  // Linux has host mode only, whose tokens come through gh: a fake one that is
  // logged in and mints a token, so the run never depends on whose machine it is on.
  writeFileSync(path.join(bin, 'gh'), '#!/bin/sh\ncase "$1" in auth) exit 0 ;; api) echo fake-token ;; esac\n');
  chmodSync(path.join(bin, 'ssh'), 0o755);
  chmodSync(path.join(bin, 'scp'), 0o755);
  chmodSync(path.join(bin, 'gh'), 0o755);
  const {
    GITHUB_STEP_SUMMARY: _GITHUB_STEP_SUMMARY,
    RUNNER_HOME: _RUNNER_HOME,
    REMOTE_RUNNER_HOME: _REMOTE_RUNNER_HOME,
    RUNNER_XCODE_XIP: _RUNNER_XCODE_XIP,
    GH_TOKEN: _GH_TOKEN,
    GITHUB_TOKEN: _GITHUB_TOKEN,
    ...rest
  } = process.env;
  const env = { ...rest, PATH: `${bin}:${process.env.PATH}` };
  const result = spawnSync(process.execPath, [BIN, 'box', 'https://github.com/example-owner', '--mode', 'host'], {
    encoding: 'utf8',
    env,
  });
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /could not unpack the runner files/);
  const listing = spawnSync('tar', ['-tzf', shipped], { encoding: 'utf8' });
  assert.equal(listing.status, 0, listing.stderr);
  const entries = listing.stdout.split('\n').filter(Boolean);
  for (const file of [
    'runner/remote-setup.sh',
    'runner/host-setup.sh',
    'runner/lib.sh',
    'runner/platform/linux.sh',
    'runner/platform/linux-runner.service',
    'runner/platform/linux-adb.service',
    'lib/common.sh',
    'lib/versions.sh',
    'setup/lib.sh',
  ]) {
    assert.ok(entries.includes(file), `${file} is not shipped`);
  }
  const { files } = JSON.parse(readFileSync(path.join(here, 'package.json'), 'utf8'));
  for (const top of new Set(entries.map((entry) => entry.split('/')[0]))) {
    assert.ok(
      files.includes(top),
      `${top}/ is shipped to the machine but not in package.json files, so the installed package lacks it`,
    );
  }
});

test('as a command it sets the Linux platform for remote-setup, which refuses a Mac and names setup-macos-runner', () => {
  const bin = path.join(work, 'mac-bin');
  mkdirSync(bin, { recursive: true });
  writeFileSync(
    path.join(bin, 'ssh'),
    '#!/bin/sh\ncat > /dev/null\ncase "$*" in *" facts "*) printf "platform=Darwin\\narch=arm64\\n"; exit 0 ;; esac\nexit 1\n',
  );
  chmodSync(path.join(bin, 'ssh'), 0o755);
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, REMOTE_SETUP_PLATFORM: 'macos' };
  const result = spawnSync(process.execPath, [BIN, 'box', 'https://github.com/example-owner', '--mode', 'host'], {
    encoding: 'utf8',
    env,
  });
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /box is a Mac; set it up with setup-macos-runner/);
});

test('main answers --help with its usage on stdout and exit 0, before anything else', () => {
  const out: string[] = [];
  const code = main(['--help'], {
    log: (line: string) => out.push(line),
    run: () => assert.fail('--help ran something'),
  });
  assert.equal(code, 0);
  assert.match(out.join(''), /^ +setup-linux-runner(?: |$)/m);
  assert.match(out.join(''), /bump the package in the app and run it again/);
  // Every flag remote-setup.sh takes is in the usage.
  for (const flag of [
    '--mode',
    '--runners',
    '--labels',
    '--name',
    '--group',
    '--no-android-e2e',
    '--yes',
    '--status',
    '--remove',
  ]) {
    assert.match(out.join(''), new RegExp(`${flag}\\b`), `${flag} is not in the usage`);
  }
});
