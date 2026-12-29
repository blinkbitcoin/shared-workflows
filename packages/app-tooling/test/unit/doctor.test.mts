import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import {
  BOOTSTRAP,
  type CheckOptions,
  type CommandRunner,
  check,
  checkCommand,
  checkTool,
  compareVersions,
  DEFAULTS,
  main,
  mergeRequirements,
  parseVersion,
  type RepositoryFindings,
  type RequirementEntry,
  type Requirements,
  type RequirementsFile,
  readRequirements,
  repositoryScope,
  syncFix,
  type ToolRequirement,
  type Version,
} from '../../src/bin/doctor.mts';
import { miseSynced } from '../../src/lib/sync-files.mts';

const HERE = path.join(import.meta.dirname, '..', '..');
const tmp = mkdtempSync(path.join(tmpdir(), 'doctor-'));
after(() => rmSync(tmp, { recursive: true, force: true }));

let n = 0;
/** A throwaway repository holding the files a case hands it. */
const repository = (files: Record<string, string> = {}) => {
  const dir = path.join(tmp, `repository-${++n}`);
  mkdirSync(dir, { recursive: true });
  for (const [name, text] of Object.entries(files)) writeFileSync(path.join(dir, name), text);
  return dir;
};

/** A `run` that answers each command from `outputs`: a string, or an error to throw. */
const fakeRun =
  (outputs: Record<string, string | Error>): CommandRunner =>
  (command) => {
    const answer = outputs[command];
    if (answer instanceof Error) throw answer;
    return answer as string;
  };

const failed = (streams: { stdout?: string; stderr?: string | null }) => Object.assign(new Error('exit 1'), streams);
/** A `run` on a machine with nothing installed: every command fails silently. */
const nothingInstalled = () => {
  throw failed({});
};

test('parseVersion extracts the first semver-ish token', () => {
  assert.deepEqual(parseVersion('Xcode 26.6\nBuild version 17F45'), [26, 6, 0]);
  assert.deepEqual(parseVersion('v24.13.0'), [24, 13, 0]);
  assert.equal(parseVersion('no version here'), null);
});

test('compareVersions orders numerically', () => {
  assert.equal(compareVersions([26, 6, 0], [26, 4, 0]), 1);
  assert.equal(compareVersions([1, 2, 3], [1, 2, 3]), 0);
  assert.equal(compareVersions([0, 9, 0], [1, 0, 0]), -1);
});

test('checkTool accepts a version at or above the minimum', () => {
  const tool = { command: 'node --version', minimum: '24.0.0' };
  assert.deepEqual(checkTool(tool, fakeRun({ 'node --version': 'v24.13.1\n' })), { ok: true, version: '24.13.1' });
});

test('checkTool rejects a version below the minimum', () => {
  const tool = { command: 'pod --version', minimum: '1.16.0' };
  assert.deepEqual(checkTool(tool, fakeRun({ 'pod --version': '1.15.2' })), {
    ok: false,
    reason: 'found 1.15.2, need >= 1.16.0',
  });
});

test('checkTool reads the version a failing command still printed', () => {
  // Some tools print their version and exit non-zero; the output is the answer.
  const tool = { command: 'watchman --version', minimum: '2024.0.0' };
  assert.equal(checkTool(tool, fakeRun({ 'watchman --version': failed({ stdout: '2025.1.6.0\n' }) })).ok, true);
});

test('checkTool reports a command with no output as not found', () => {
  const tool = { command: 'ruby --version', minimum: '3.3.0' };
  assert.deepEqual(checkTool(tool, fakeRun({ 'ruby --version': failed({}) })), { ok: false, reason: 'not found' });
  assert.deepEqual(checkTool(tool, fakeRun({ 'ruby --version': failed({ stdout: '' }) })), {
    ok: false,
    reason: 'not found',
  });
});

test('checkTool reports output with no version in it', () => {
  const tool = { command: 'java -version 2>&1', minimum: '17.0.0' };
  assert.deepEqual(checkTool(tool, fakeRun({ 'java -version 2>&1': ' no java here \n' })), {
    ok: false,
    reason: 'no version in its output: no java here',
  });
});

test('checkCommand reports the exit status, from whichever stream said why', () => {
  assert.deepEqual(
    checkCommand({ command: 'true' }, () => ''),
    { ok: true },
  );
  const onStdout = checkCommand({ command: 'bundle check' }, () => {
    throw failed({ stdout: "Could not find gem 'fastlane'.\nmore noise\n" });
  });
  assert.deepEqual(onStdout, { ok: false, reason: "Could not find gem 'fastlane'." });
  // `bundle check` reports on stderr with an empty stdout.
  const onStderr = checkCommand({ command: 'bundle check' }, () => {
    throw failed({ stdout: '', stderr: 'The following gems are missing\n * fastlane\n' });
  });
  assert.equal(onStderr.ok === false && onStderr.reason, 'The following gems are missing');
  const silent = checkCommand({ command: 'x' }, () => {
    throw failed({ stdout: '  ', stderr: null });
  });
  assert.deepEqual(silent, { ok: false, reason: 'command failed' });
});

test('mergeRequirements: a repository replaces by name, adds, and skips', () => {
  const base: RequirementsFile = {
    tools: [
      { name: 'node', minimum: '24.0.0' },
      { name: 'maestro', minimum: '2.10.0' },
    ],
    commands: [{ name: 'ruby gems' }],
    env: [{ name: 'ANDROID_HOME' }],
  };
  const merged = mergeRequirements(base, {
    tools: [
      { name: 'node', minimum: '25.0.0' },
      { name: 'bun', minimum: '1.0.0' },
      { name: 'maestro', skip: true },
    ],
  });
  assert.deepEqual(merged, {
    tools: [
      { name: 'node', minimum: '25.0.0' },
      { name: 'bun', minimum: '1.0.0' },
    ],
    commands: [{ name: 'ruby gems' }],
    env: [{ name: 'ANDROID_HOME' }],
  });
  assert.deepEqual(mergeRequirements({}), { tools: [], commands: [], env: [] });
});

test('readRequirements is the package file alone, or with the repository file on top', () => {
  const defaults = JSON.parse(readFileSync(DEFAULTS, 'utf8'));
  assert.deepEqual(readRequirements(repository()), mergeRequirements(defaults));
  const root = repository({
    'doctor.requirements.json': JSON.stringify({ env: [{ name: 'APP_PORT_BASE', hint: 'mise trust' }] }),
  });
  const req = readRequirements(root);
  assert.deepEqual(
    req.env.map((v) => v.name),
    ['ANDROID_HOME', 'APP_PORT_BASE'],
  );
});

test('readRequirements names a malformed file', () => {
  const root = repository({ 'doctor.requirements.json': '{ nope' });
  assert.throws(
    () => readRequirements(root),
    (error: Error) => error.message.startsWith(path.join(root, 'doctor.requirements.json')),
  );
});

test('the package requirements check the Ruby gems only where there is a Gemfile', () => {
  const gems = readRequirements(repository()).commands.find((entry) => entry.command === 'bundle check');
  assert.ok(gems, 'no `bundle check` entry in doctor.requirements.json');
  assert.equal(gems.when, 'Gemfile');
});

test('the maestro minimum is not newer than the version setup installs', () => {
  const versions = readFileSync(path.join(HERE, 'lib', 'versions.sh'), 'utf8');
  const pinned = parseVersion(/MAESTRO_VERSION="([^"]+)"/.exec(versions)?.[1] as string) as Version;
  const maestro = readRequirements(repository()).tools.find((tool) => tool.name === 'maestro') as ToolRequirement;
  assert.ok(
    compareVersions(parseVersion(maestro.minimum) as Version, pinned) <= 0,
    `maestro minimum ${maestro.minimum} is newer than the pin`,
  );
});

const REQ: Requirements = {
  tools: [
    { name: 'node', command: 'node --version', minimum: '24.0.0', hint: 'mise install' },
    {
      name: 'xcodebuild',
      command: 'xcodebuild -version',
      minimum: '26.4.0',
      hint: 'Install Xcode',
      platform: 'darwin',
    },
    { name: 'maestro', command: 'maestro --version', minimum: '2.0.0', hint: 'curl maestro', optional: true },
  ],
  commands: [{ name: 'ruby gems', command: 'bundle check', hint: 'bundle install', when: 'Gemfile' }],
  env: [{ name: 'APP_PORT_BASE', hint: 'mise trust' }],
};

/** Runs `check` against REQ and captures what it writes. */
const doctor = (options: Omit<CheckOptions, 'write'>) => {
  let text = '';
  const code = check(REQ, { write: (chunk) => (text += chunk), ...options });
  return { code, lines: text.split('\n') };
};

test('check reports all good when every check passes', () => {
  const { code, lines } = doctor({
    platform: 'darwin',
    env: { APP_PORT_BASE: 'from-mise' },
    exists: () => true,
    run: fakeRun({
      'node --version': 'v24.13.0',
      'xcodebuild -version': 'Xcode 26.4',
      'maestro --version': '2.1.0',
      'bundle check': '',
    }),
  });
  assert.equal(code, 0);
  assert.deepEqual(lines, [
    'ok    node 24.13.0',
    'ok    xcodebuild 26.4.0',
    'ok    maestro 2.1.0',
    'ok    ruby gems',
    'ok    $APP_PORT_BASE=from-mise',
    '',
    'All good.',
    '',
  ]);
});

test('check skips other platforms and absent files with a line saying why, warns on optional tools and counts every failure', () => {
  const { code, lines } = doctor({
    platform: 'linux',
    env: {},
    exists: () => false,
    run: fakeRun({ 'node --version': 'v22.1.0', 'maestro --version': failed({}) }),
  });
  assert.equal(code, 1);
  assert.deepEqual(lines, [
    'FAIL  node: found 22.1.0, need >= 24.0.0',
    '      fix: mise install',
    'skip  xcodebuild: checked on darwin only',
    'warn  maestro: not found',
    '      fix: curl maestro',
    'skip  ruby gems: no Gemfile in this repository',
    'FAIL  $APP_PORT_BASE is not set',
    '      fix: mise trust',
    '',
    '2 problem(s). Fix them and run the doctor again.',
    '',
  ]);
});

test('check fails a command that fails', () => {
  const { code, lines } = doctor({
    platform: 'linux',
    env: { APP_PORT_BASE: '8080' },
    exists: () => true,
    run: fakeRun({
      'node --version': 'v24.0.0',
      'maestro --version': '2.1.0',
      'bundle check': failed({ stderr: 'Could not find gem fastlane' }),
    }),
  });
  assert.equal(code, 1);
  assert.ok(lines.join('\n').includes('FAIL  ruby gems: Could not find gem fastlane\n      fix: bundle install'));
});

test('main checks the directory it runs in, or the one --root names', () => {
  const root = repository({
    'doctor.requirements.json': JSON.stringify({
      tools: [],
      commands: [],
      env: [
        { name: 'ANDROID_HOME', skip: true },
        { name: 'DOCTOR_CASE', hint: 'set it' },
      ],
    }),
  });
  const defaults = path.join(tmp, 'empty.json');
  writeFileSync(defaults, '{}');
  const runs: [argv: string[], cwd: string][] = [
    [[], root],
    [['--root', path.basename(root)], tmp],
  ];
  for (const [argv, cwd] of runs) {
    let text = '';
    const code = main(argv, { cwd, defaults, env: { DOCTOR_CASE: 'yes' }, write: (chunk) => (text += chunk) });
    assert.equal(code, 0, text);
    assert.match(text, /ok {4}\$DOCTOR_CASE=yes/);
  }
});

test('main: a bad argument or a malformed requirements file is a usage error', () => {
  const errors: string[] = [];
  assert.equal(main(['--nope'], { error: (line) => errors.push(line) }), 2);
  assert.equal(errors[0], 'usage: doctor [--root DIR]');
  const root = repository({ 'doctor.requirements.json': '{ nope' });
  assert.equal(main([], { cwd: root, error: (line) => errors.push(line) }), 2);
  assert.match(errors[1] as string, /^doctor: .*doctor\.requirements\.json/);
});

test('as a program it checks the package requirements and fails when nothing is on PATH', () => {
  const result = spawnSync(process.execPath, [path.join(HERE, 'src', 'bin', 'doctor.mts')], {
    cwd: repository(),
    encoding: 'utf8',
    // An empty PATH makes every tool "not found" on any machine. The rest of the
    // environment is kept so NODE_V8_COVERAGE lets the child count toward coverage.
    env: { ...process.env, PATH: '', ANDROID_HOME: '' },
  });
  assert.equal(result.status, 1);
  assert.match(
    result.stdout,
    /^FAIL {2}node: not found\n {6}fix: bash node_modules\/@blinkbitcoin\/app-tooling\/setup\/toolchain\.sh /m,
  );
  // A directory with no package.json builds no native app, so nothing native is asked of it.
  assert.match(result.stdout, /^skip {2}adb: no Android build in this repository \(there is no package\.json\)$/m);
  assert.doesNotMatch(result.stdout, /FAIL {2}(adb|java|ruby|watchman|xcodebuild|pod|\$ANDROID_HOME)/);
  assert.match(result.stdout, /problem\(s\)\. Fix them and run the doctor again\./);
});

test('main answers --help with its usage on stdout and exit 0, before anything else', async () => {
  const out: string[] = [];
  const err: string[] = [];
  const code = await main(['--help'], { write: (text) => out.push(text), error: (line) => err.push(line) });
  assert.equal(code, 0);
  assert.match(out.join(''), /^ +doctor(?: |$)/m);
  assert.deepEqual(err, []);
});

// --- the repository: in sync with the shared tooling ---------------------------

const machineOk: Omit<CheckOptions, 'write'> = {
  platform: 'linux',
  env: { APP_PORT_BASE: '8080' },
  exists: () => false,
  run: fakeRun({ 'node --version': 'v24.0.0', 'maestro --version': '2.1.0' }),
};

test('each difference sync-tooling finds is a FAIL it fixes, a script of the app is a note, and check-contract is named', () => {
  const syncFindings = (root: string): RepositoryFindings => {
    assert.equal(root, '/app');
    return {
      problems: ['oxlint is missing; the shared version is 1.95.0', 'knip is ^6; the shared version is 6.48.0'],
      manual: [],
      notes: ['the "check:lint" script is the app\'s own ("eslint ."); the shared one is "oxlint ."'],
      appToolingMissing: false,
      packageManager: 'pnpm',
    };
  };
  const { code, lines } = doctor({ ...machineOk, root: '/app', syncFindings });
  assert.equal(code, 1);
  assert.deepEqual(lines.slice(-10), [
    'FAIL  oxlint is missing; the shared version is 1.95.0',
    '      fix: pnpm exec sync-tooling',
    'FAIL  knip is ^6; the shared version is 6.48.0',
    '      fix: pnpm exec sync-tooling',
    'note  the "check:lint" script is the app\'s own ("eslint ."); the shared one is "oxlint ."',
    '',
    'Everything else CI holds this repository to: pnpm exec check-contract',
    '',
    '2 problem(s). Fix them and run the doctor again.',
    '',
  ]);
});

test('an app in sync is one ok line, and a directory with no package.json has no repository part', () => {
  const inSync = doctor({
    ...machineOk,
    syncFindings: () => ({ problems: [], manual: [], notes: [], appToolingMissing: false, packageManager: 'pnpm' }),
  });
  assert.equal(inSync.code, 0);
  assert.ok(inSync.lines.includes('ok    in sync with the shared tooling'));
  assert.ok(inSync.lines.includes('Everything else CI holds this repository to: pnpm exec check-contract'));
  const none = doctor({ ...machineOk, syncFindings: () => null });
  assert.equal(none.code, 0);
  assert.ok(!none.lines.some((line) => line.includes('sync') || line.includes('check-contract')));
});

test('main asks sync-tooling about the app it checks', () => {
  const root = repository({
    'package.json': JSON.stringify({ name: 'app', dependencies: { 'react-native': '0.85.3' } }),
  });
  const defaults = path.join(tmp, 'empty-requirements.json');
  writeFileSync(defaults, '{}');
  let text = '';
  const code = main([], { cwd: root, defaults, write: (chunk) => (text += chunk) });
  assert.equal(code, 1);
  // The app lacks this package, so sync-tooling can only run through pnpm dlx.
  assert.match(
    text,
    new RegExp(
      `^FAIL {2}oxlint is missing; the shared version is \\d+\\.\\d+\\.\\d+\\n {6}fix: ${BOOTSTRAP.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`,
      'm',
    ),
  );
  assert.match(text, /^FAIL {2}the "check:lint" script is missing; /m);
});

test('check reads what a requirement needs from the scope: skipped with its reason, a warning when optional, a failure when required', () => {
  const req: Requirements = {
    tools: [
      { name: 'xcodebuild', command: 'xcodebuild -version', minimum: '27.2.0', hint: 'Install Xcode', needs: 'ios' },
      { name: 'adb', command: 'adb --version', minimum: '1.0.41', hint: 'android.sh', needs: 'android' },
      { name: 'watchman', command: 'watchman --version', minimum: '2024.0.0', hint: 'toolchain.sh', needs: 'app' },
    ],
    commands: [],
    env: [{ name: 'ANDROID_HOME', hint: 'android.sh', needs: 'android' }],
  };
  const scope: CheckOptions['scope'] = {
    ios: { level: 'skip', reason: 'no iOS build in this repository (there is no ios/ native project)' },
    android: { level: 'optional', reason: 'optional: no caller builds Android in CI' },
    app: { level: 'required', reason: 'test-e2e.yml builds Android' },
  };
  let text = '';
  const code = check(req, {
    platform: 'darwin',
    env: {},
    exists: () => false,
    scope,
    run: nothingInstalled,
    write: (chunk) => (text += chunk),
  });
  assert.equal(code, 1);
  assert.deepEqual(text.split('\n'), [
    'skip  xcodebuild: no iOS build in this repository (there is no ios/ native project)',
    'warn  adb: not found (optional: no caller builds Android in CI)',
    '      fix: android.sh',
    'FAIL  watchman: not found',
    '      fix: toolchain.sh',
    'warn  $ANDROID_HOME is not set (optional: no caller builds Android in CI)',
    '      fix: android.sh',
    '',
    '1 problem(s). Fix them and run the doctor again.',
    '',
  ]);
});

test('syncFix: pnpm dlx without this package, pnpm dlx on another package manager too, pnpm exec otherwise', () => {
  assert.equal(syncFix({ appToolingMissing: true, packageManager: 'npm' }), BOOTSTRAP);
  assert.equal(syncFix({ appToolingMissing: false, packageManager: 'npm' }), BOOTSTRAP);
  assert.equal(syncFix({ appToolingMissing: false, packageManager: 'pnpm' }), 'pnpm exec sync-tooling');
});

test("a copy pinned before sync-tooling: every fix is the README's pnpm dlx command, which re-pins it, and a note says why pnpm exec finds none", () => {
  const syncFindings = () => ({
    problems: ['the "test" script is missing; the shared one is "jest"'],
    manual: [],
    notes: [],
    appToolingMissing: false,
    packageManager: 'pnpm',
    predates: '0.11.0',
  });
  const { code, lines } = doctor({ ...machineOk, syncFindings });
  assert.equal(code, 1);
  const why =
    'the installed @blinkbitcoin/app-tooling 0.11.0 predates sync-tooling, so pnpm exec finds no sync-tooling; v0 is such a copy: run sync-tooling with --ref and the commit of shared-workflows v0.31.0 or later, the first release that has it';
  const text = lines.join('\n');
  assert.ok(
    text.includes(`FAIL  the "test" script is missing; the shared one is "jest"\n      fix: ${BOOTSTRAP}\n`),
    text,
  );
  assert.ok(text.includes(`note  ${why}\n      fix: ${BOOTSTRAP}\n`), text);
});

test('a step sync-tooling leaves to you is a FAIL fixed by hand, not by running it again', () => {
  const syncFindings = () => ({
    problems: [
      '"check:native" is required and there is no shared command for it: add it to package.json by hand',
      'the "test" script is missing; the shared one is "jest"',
    ],
    manual: ['"check:native" is required and there is no shared command for it: add it to package.json by hand'],
    notes: [],
    appToolingMissing: false,
    packageManager: 'pnpm',
  });
  const { code, lines } = doctor({ ...machineOk, syncFindings });
  assert.equal(code, 1);
  const text = lines.join('\n');
  assert.ok(
    text.includes(
      'FAIL  "check:native" is required and there is no shared command for it: add it to package.json by hand\n      fix: by hand (sync-tooling cannot make this change)\n',
    ),
    text,
  );
  assert.ok(
    text.includes('FAIL  the "test" script is missing; the shared one is "jest"\n      fix: pnpm exec sync-tooling\n'),
    text,
  );
});

/** A repository on disk with the files a case gives it, directories for the names ending in /. */
const onDisk = (files: Record<string, string>) => {
  const dir = path.join(tmp, `on-disk-${++n}`);
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(path.join(dir, name.endsWith('/') ? name : path.dirname(name)), { recursive: true });
    if (!name.endsWith('/')) writeFileSync(path.join(dir, name), text);
  }
  return dir;
};
const caller = (...uses: [workflow: string, inputs?: string][]) =>
  `jobs:\n${uses.map(([workflow, inputs = ''], i) => `  job${i}:\n    uses: blinkbitcoin/shared-workflows/.github/workflows/${workflow}@v0\n${inputs}`).join('')}`;

/** The package's own requirements, checked against a repository on disk on a machine with nothing installed. */
const machineWithNothing = (root: string, platform = 'darwin') => {
  let text = '';
  const code = check(readRequirements(root), {
    root,
    platform,
    env: {},
    run: nothingInstalled,
    scope: repositoryScope(root, { platform }),
    write: (chunk) => (text += chunk),
  });
  const state = Object.fromEntries(
    text
      .split('\n')
      .filter((line) => /^(ok|warn|skip|FAIL) /.test(line))
      .map((line) => {
        const match = /^(\S+)\s+(\$?[\w ]+?)(?::| is not set)/.exec(line);
        const [, level, label] = match as unknown as [string, string, string];
        return [label, level];
      }),
  );
  return { code, state, text };
};
const NATIVE = ['watchman', 'ruby', 'java', 'adb', 'xcodebuild', 'pod', '$ANDROID_HOME'];
const only = (state: Record<string, string>, names: string[]) =>
  Object.fromEntries(names.map((name) => [name, state[name]]));

test('a mobile Expo app whose CI builds both platforms needs the whole toolchain', () => {
  const root = onDisk({
    'package.json': JSON.stringify({ name: 'app', dependencies: { expo: '~58.0.0', 'react-native': '0.85.3' } }),
    '.github/workflows/ci.yml': caller(['test-e2e.yml', '    with:\n      ios: true\n']),
  });
  const { code, state } = machineWithNothing(root);
  assert.equal(code, 1);
  assert.deepEqual(only(state, NATIVE), Object.fromEntries(NATIVE.map((name) => [name, 'FAIL'])));
  assert.equal(state.maestro, 'warn');
});

test('a bare app with both native projects and the native build workflows needs the whole toolchain', () => {
  const root = onDisk({
    'package.json': JSON.stringify({ name: 'app', dependencies: { 'react-native': '0.85.3' } }),
    'ios/': '',
    'android/': '',
    '.github/workflows/cd-internal.yml': caller(['build-ios.yml'], ['build-android.yml']),
  });
  const { state } = machineWithNothing(root);
  assert.deepEqual(only(state, NATIVE), Object.fromEntries(NATIVE.map((name) => [name, 'FAIL'])));
});

test('a repository with no native project, web-only or a library, skips every native tool and still checks the rest', () => {
  for (const pkg of [
    { name: 'library', devDependencies: { typescript: '7.0.0' } },
    { name: 'site', dependencies: { react: '19.2.0' } },
  ]) {
    const root = onDisk({
      'package.json': JSON.stringify(pkg),
      '.github/workflows/ci.yml': caller(['check.yml'], ['build-web.yml']),
    });
    const { state, text } = machineWithNothing(root);
    assert.deepEqual(only(state, NATIVE), Object.fromEntries(NATIVE.map((name) => [name, 'skip'])), text);
    assert.equal(state.maestro, 'skip');
    assert.deepEqual(only(state, ['mise', 'git', 'node', 'pnpm']), {
      mise: 'FAIL',
      git: 'FAIL',
      node: 'FAIL',
      pnpm: 'FAIL',
    });
    assert.match(
      text,
      /^skip {2}xcodebuild: no iOS build in this repository \(package\.json has no react-native or expo dependency\)$/m,
    );
  }
  // An Expo app whose app.json names only the web is the same.
  const web = onDisk({
    'package.json': JSON.stringify({ name: 'web', dependencies: { expo: '~58.0.0', 'react-native': '0.85.3' } }),
    'app.json': '{"expo":{"platforms":["web"]}}',
  });
  assert.deepEqual(
    only(machineWithNothing(web).state, NATIVE),
    Object.fromEntries(NATIVE.map((name) => [name, 'skip'])),
  );
});

test('an Android-only app needs the Android tools and skips Xcode and CocoaPods, naming why', () => {
  const root = onDisk({
    'package.json': JSON.stringify({ name: 'app', dependencies: { 'react-native': '0.85.3' } }),
    'android/': '',
    '.github/workflows/ci.yml': caller(['test-e2e.yml']),
  });
  const { state, text } = machineWithNothing(root);
  assert.deepEqual(only(state, NATIVE), {
    watchman: 'FAIL',
    ruby: 'FAIL',
    java: 'FAIL',
    adb: 'FAIL',
    xcodebuild: 'skip',
    pod: 'skip',
    $ANDROID_HOME: 'FAIL',
  });
  assert.match(text, /^skip {2}xcodebuild: no iOS build in this repository \(there is no ios\/ native project\)$/m);
});

test('on Linux the iOS toolchain does not apply, and a mobile app with no native CI caller only warns', () => {
  const root = onDisk({
    'package.json': JSON.stringify({ name: 'app', dependencies: { expo: '~58.0.0', 'react-native': '0.85.3' } }),
    '.github/workflows/ci.yml': caller(['check.yml'], ['test-unit.yml']),
  });
  const linux = machineWithNothing(root, 'linux');
  assert.match(linux.text, /^skip {2}xcodebuild: iOS builds need macOS, and this machine is linux$/m);
  assert.match(linux.text, /^skip {2}watchman: checked on darwin only$/m);
  assert.deepEqual(only(linux.state, ['java', 'adb', '$ANDROID_HOME', 'ruby']), {
    java: 'warn',
    adb: 'warn',
    $ANDROID_HOME: 'warn',
    ruby: 'warn',
  });
  assert.match(linux.text, /^warn {2}adb: not found \(optional: no caller builds Android in CI\)\n {6}fix: /m);
});

test('a repository whose package.json does not parse has every tool checked, and its fix is by hand', () => {
  const root = onDisk({ 'package.json': '{ nope' });
  const scope = repositoryScope(root, { platform: 'darwin' });
  assert.deepEqual([scope.ios.level, scope.android.level], ['required', 'required']);
  const defaults = path.join(tmp, 'no-requirements.json');
  writeFileSync(defaults, '{}');
  let text = '';
  assert.equal(main([], { cwd: root, defaults, write: (chunk) => (text += chunk) }), 1);
  assert.match(
    text,
    /^FAIL {2}.*package\.json is not valid JSON: .*\n {6}fix: by hand \(sync-tooling cannot make this change\)$/m,
  );
});

test('an app on npm with this package installed is told the pnpm dlx bootstrap, never a bare npx', () => {
  const root = onDisk({
    'package.json': JSON.stringify({
      name: 'app',
      packageManager: 'npm@11.0.0',
      devDependencies: {
        '@blinkbitcoin/app-tooling': 'github:blinkbitcoin/shared-workflows#abc&path:/packages/app-tooling',
      },
    }),
    'package-lock.json': '{}',
  });
  const defaults = path.join(tmp, 'no-requirements-npm.json');
  writeFileSync(defaults, '{}');
  let text = '';
  assert.equal(main([], { cwd: root, defaults, write: (chunk) => (text += chunk) }), 1);
  const escaped = BOOTSTRAP.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  assert.match(
    text,
    new RegExp(
      `^FAIL {2}the app is on npm \\(package-lock\\.json\\): sync-tooling moves it to pnpm\\n {6}fix: ${escaped}$`,
      'm',
    ),
  );
  assert.doesNotMatch(text, /fix: pnpm exec sync-tooling/);
});

test('a TypeScript 7 step sync-tooling only names is fixed by hand', () => {
  const root = onDisk({
    'package.json': JSON.stringify({
      name: 'app',
      packageManager: 'pnpm@12.0.0',
      devDependencies: {
        '@blinkbitcoin/app-tooling': 'github:blinkbitcoin/shared-workflows#abc&path:/packages/app-tooling',
      },
    }),
    'tsconfig.json': '{ "compilerOptions": { "baseUrl": "." } }',
  });
  const defaults = path.join(tmp, 'no-requirements-ts.json');
  writeFileSync(defaults, '{}');
  let text = '';
  main([], { cwd: root, defaults, write: (chunk) => (text += chunk) });
  assert.match(
    text,
    /^FAIL {2}tsconfig\.json sets baseUrl, .*\n {6}fix: by hand \(sync-tooling cannot make this change\)$/m,
  );
  assert.match(text, /^ {6}fix: pnpm exec sync-tooling$/m);
});

// Each fix hint, held to what the command it names really does.
const requirements = JSON.parse(readFileSync(DEFAULTS, 'utf8')) as Requirements;
const every: RequirementEntry[] = [...requirements.tools, ...requirements.commands, ...requirements.env];
const entryOf = (name: string) => every.find((entry) => entry.name === name) as RequirementEntry;
const toolOf = (name: string) => requirements.tools.find((tool) => tool.name === name) as ToolRequirement;
const hintOf = (name: string) => entryOf(name).hint;

test('every script a hint names ships in this package', () => {
  const named = every.flatMap((entry) =>
    [...entry.hint.matchAll(/node_modules\/@blinkbitcoin\/app-tooling\/(\S+\.sh)/g)].map((m) => m[1] as string),
  );
  assert.ok(named.length >= 5, named.join(', '));
  for (const script of named)
    assert.ok(existsSync(path.join(HERE, script)), `${script} is named in a hint and is not in the package`);
  assert.ok(
    every.every((entry) => entry.hint),
    'every requirement carries a hint',
  );
});

test('java and ruby are pinned with mise use, as the .mise.toml sync-tooling writes pins neither and toolchain.sh installs only what it pins', () => {
  const written = miseSynced(null).text;
  assert.doesNotMatch(written, /^(java|ruby)\s*=/m);
  assert.match(written, /^node = /m);
  assert.match(readFileSync(path.join(HERE, 'setup', 'toolchain.sh'), 'utf8'), /mise install/);
  assert.match(hintOf('java'), /^mise use --path \.mise\.toml java@temurin-17 /);
  assert.match(hintOf('ruby'), /^mise use --path \.mise\.toml ruby@3\.3 /);
  assert.doesNotMatch(hintOf('java'), /toolchain\.sh/);
});

test('the node and pnpm hints pin the versions versions.json does, and the node minimum is the package engines floor', () => {
  const versions = JSON.parse(readFileSync(path.join(HERE, 'versions.json'), 'utf8')).tools;
  assert.match(hintOf('node'), new RegExp(`mise use --path \\.mise\\.toml node@${versions.node.version}\\)`));
  assert.match(hintOf('pnpm'), new RegExp(`mise use --path \\.mise\\.toml pnpm@${versions.pnpm.version}\\)`));
  const { engines } = JSON.parse(readFileSync(path.join(HERE, 'package.json'), 'utf8')) as {
    engines: { node: string };
  };
  const floor = /^>=(\S+)$/.exec(engines.node)?.[1] as string;
  assert.deepEqual(parseVersion(toolOf('node').minimum), parseVersion(floor));
});

test('the mise minimum is the floor versions.json names, so an older mise fails with the upgrade fix and the floor passes', () => {
  const floor = JSON.parse(readFileSync(path.join(HERE, 'versions.json'), 'utf8')).minimums.mise;
  const mise = toolOf('mise');
  assert.equal(mise.minimum, floor);
  assert.match(mise.hint, /^upgrade mise \(brew upgrade mise, or mise self-update\)/);
  const run = (version: string) => fakeRun({ 'mise --version': `${version} macos-arm64 (2026-09-02)\n` });
  assert.deepEqual(checkTool(mise, run('2026.9.1')), { ok: false, reason: `found 2026.9.1, need >= ${floor}` });
  assert.deepEqual(checkTool(mise, run(floor)), { ok: true, version: floor });
});

test('the Android hints say how what android.sh records reaches the shell, and the maestro hint the dev shell first, then where the installer puts it', () => {
  assert.match(readFileSync(path.join(HERE, 'setup', 'android.sh'), 'utf8'), /set_env_local ANDROID_HOME/);
  assert.match(hintOf('ANDROID_HOME'), /\.env\.local.*_\.file = "\.env\.local".*export ANDROID_HOME/);
  assert.match(hintOf('adb'), /add \$ANDROID_HOME\/platform-tools to PATH$/);
  assert.match(readFileSync(path.join(HERE, 'ci', 'maestro-install.sh'), 'utf8'), /MAESTRO_DIR:-\$HOME\/\.maestro/);
  // The suite scripts run a maestro already on PATH before ~/.maestro/bin
  // (e2e/android-maestro.sh, e2e/ios-maestro.sh), so the dev shell's comes
  // first and the installer is the fallback.
  assert.match(
    readFileSync(path.join(HERE, 'e2e', 'android-maestro.sh'), 'utf8'),
    /command -v maestro >\/dev\/null 2>&1 \|\| export PATH="\$PATH:\$HOME\/\.maestro\/bin"/,
  );
  assert.match(
    hintOf('maestro'),
    /^put the maestro your dev shell provides \(Nix, mise\) on PATH, .*; without one: bash node_modules\/@blinkbitcoin\/app-tooling\/ci\/maestro-install\.sh, then add ~\/\.maestro\/bin to PATH$/,
  );
});

test("the pnpm dlx fix is sync-tooling's own usage line", () => {
  assert.ok(readFileSync(path.join(HERE, 'src', 'bin', 'sync-tooling.mts'), 'utf8').includes(`//   ${BOOTSTRAP}\n`));
});

test('the native requirements say which platform they need, and Xcode and CocoaPods stay on a Mac', () => {
  const needs = Object.fromEntries(every.filter((entry) => entry.needs).map((entry) => [entry.name, entry.needs]));
  assert.deepEqual(needs, {
    watchman: 'app',
    ruby: 'app',
    java: 'android',
    adb: 'android',
    xcodebuild: 'ios',
    pod: 'ios',
    maestro: 'app',
    ANDROID_HOME: 'android',
  });
  for (const name of ['xcodebuild', 'pod', 'watchman']) assert.equal(entryOf(name).platform, 'darwin');
});

test('a package linked to a local clone is a FAIL whose fix is sync-tooling without --from, and the app is not "in sync"', () => {
  const syncFindings = () => ({
    problems: [],
    manual: [],
    notes: [],
    appToolingMissing: false,
    packageManager: 'pnpm',
    predates: null,
    linked: [{ name: '@blinkbitcoin/app-tooling', field: 'devDependencies', spec: 'link:/clone/packages/app-tooling' }],
  });
  const { code, lines } = doctor({ ...machineOk, syncFindings });
  assert.equal(code, 1);
  const text = lines.join('\n');
  assert.ok(
    text.includes(
      'FAIL  @blinkbitcoin/app-tooling is linked to a local clone (link:/clone/packages/app-tooling), which installs on this machine only\n      fix: run sync-tooling without --from to pin a shared-workflows commit\n',
    ),
    text,
  );
  assert.ok(!text.includes('in sync with the shared tooling'), text);
  assert.ok(text.includes('1 problem(s)'), text);
});

test('no fix the doctor prints is a bare npx of one of our programs', () => {
  for (const packageManager of ['npm', 'yarn', 'bun', 'pnpm', undefined]) {
    for (const appToolingMissing of [true, false]) {
      for (const predates of ['0.11.0', null]) {
        const fix = syncFix({ appToolingMissing, predates, packageManager: packageManager as string });
        assert.doesNotMatch(fix, /\bnpx\b/, `${packageManager} ${appToolingMissing} ${predates}: ${fix}`);
      }
    }
  }
});
