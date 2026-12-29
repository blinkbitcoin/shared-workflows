import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { defaultIo, readCallers, readConsumer, readContract } from '../../src/bin/check-contract.mts';
import { type Args, main, parseArgs, plan, pnpmFailed, syncFindings } from '../../src/bin/sync-tooling.mts';
import { pinProblems } from '../../src/lib/pin.mts';
import { PLATFORMS } from '../../src/lib/platforms.mts';
import { readDevDependencies } from '../../src/lib/sync-dependencies.mts';
import { withoutE2e } from '../../src/lib/sync-files.mts';
import { SHARED_FIX_SCRIPTS, SHARED_SCRIPTS } from '../../src/lib/sync-scripts.mts';

const BIN = fileURLToPath(new URL('../../src/bin/sync-tooling.mts', import.meta.url));
const scratch = mkdtempSync(path.join(tmpdir(), 'sync-tooling-'));
after(() => rmSync(scratch, { recursive: true, force: true }));
const devDependencies = readDevDependencies();

// The scripts a fresh app gets: the checks and unit profiles (it calls no
// workflow yet), every row on by default, and the Expo health check on Expo.
const SHARED = [
  'check:types',
  'check:lint',
  'check:format',
  'check:unused',
  'check:spell',
  'check:docs',
  'check:licenses',
  'check:audit',
  'check:ci',
  'check:secrets',
  'test:coverage',
  'test:scripts',
];
const EXPO_PINS = [
  '@biomejs/biome',
  '@commitlint/cli',
  '@commitlint/config-conventional',
  '@testing-library/react-native',
  '@typescript/native',
  'eslint-plugin-expo',
  'expo-doctor',
  'jest',
  'knip',
  'lefthook',
  'oxlint',
];

let count = 0;
/** An app directory holding `pkg` (a string is written as it is) and its workflow files. */
function app(pkg: object | string | null, workflows: Record<string, string> = {}) {
  const dir = path.join(scratch, `app-${count++}`);
  mkdirSync(path.join(dir, '.github', 'workflows'), { recursive: true });
  if (pkg !== null)
    writeFileSync(path.join(dir, 'package.json'), typeof pkg === 'string' ? pkg : `${JSON.stringify(pkg, null, 2)}\n`);
  for (const [name, text] of Object.entries(workflows))
    writeFileSync(path.join(dir, '.github', 'workflows', name), text);
  return dir;
}
// Every app here has the package already, as a local copy; the bootstrap tests take it away.
const OWN = { '@blinkbitcoin/app-tooling': 'file:../app-tooling' };
const EXPO = { name: 'app', dependencies: { expo: '~58.0.0', react: '19.2.0', ...OWN } };
const BARE = { name: 'app', dependencies: { 'react-native': '0.85.3', ...OWN } };
/** node_modules as `pnpm install` leaves it: every pinned package at its version, or as `versions` says. */
function install(dir: string, versions: Record<string, string> = {}) {
  for (const [name, version] of Object.entries({ ...devDependencies.pins, ...versions })) {
    mkdirSync(path.join(dir, 'node_modules', name), { recursive: true });
    const text = version === 'broken' ? '{' : JSON.stringify({ name, version });
    writeFileSync(path.join(dir, 'node_modules', name, 'package.json'), text);
  }
}
/** The line a run ends with, after the next steps it lists, without the count. */
const status = (log: string[]) => (log.at(-1) as string).replace(/: \d+ steps left$/, '');
/** Whether the run lists `text` as one of its numbered next steps. */
const stepped = (log: string[], text: string) => log.some((line) => /^ {2}\d+\. /.test(line) && line.includes(text));
/** An app's package.json, as these cases read it back. */
interface AppPackage {
  name: string;
  packageManager?: string;
  scripts: Record<string, string>;
  dependencies: Record<string, string>;
  devDependencies: Record<string, string>;
  eslintConfig?: unknown;
  prettier?: unknown;
  workspaces?: string[];
}
const read = (dir: string): AppPackage => JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8'));
/** syncFindings, for an app that has something to read. */
function findingsOf(...given: Parameters<typeof syncFindings>) {
  const found = syncFindings(...given);
  assert.ok(found);
  return found;
}
const call = (workflow: string, inputs = '') =>
  `jobs:\n  a:\n    uses: blinkbitcoin/shared-workflows/.github/workflows/${workflow}@v0\n${inputs}`;

/** main over `dir`, git never asked (nothing is tracked), recording what it ran and said. */
function run(
  argv: string[],
  dir: string,
  { fails = null, answers = {} }: { fails?: string | null; answers?: Record<string, string | Error> } = {},
) {
  const out: { log: string[]; error: string[]; exec: unknown[][]; envs: NodeJS.ProcessEnv[] } = {
    log: [],
    error: [],
    exec: [],
    envs: [],
  };
  const code = main(argv, {
    cwd: dir,
    io: { ...defaultIo, tracked: () => false },
    log: (line) => out.log.push(line),
    error: (line) => out.error.push(line),
    exec: (cmd, args, opts) => {
      out.envs.push(opts.env as NodeJS.ProcessEnv);
      out.exec.push([cmd, ...args, opts.cwd === dir ? '<app>' : opts.cwd]);
      if (fails && args.includes(fails)) throw new Error(`Command failed: ${cmd} ${args.join(' ')}`);
      // What a command prints, by its name and first argument; an Error is thrown.
      const answer = answers[`${cmd} ${args[0]}`];
      if (answer instanceof Error) throw answer;
      return answer;
    },
  });
  return { code, ...out };
}

test('a fresh Expo app gets the shared scripts and pins, then pnpm install and expo install for the SDK-tied packages', () => {
  const dir = app(EXPO);
  const { code, log, error, exec } = run([], dir);
  assert.deepEqual({ code, error }, { code: 0, error: [] });
  const pkg = read(dir);
  assert.deepEqual(Object.keys(pkg.scripts).toSorted(), [...SHARED, 'check:expo-health', 'prepare'].toSorted());
  for (const name of Object.keys(pkg.scripts))
    assert.equal(pkg.scripts[name], SHARED_SCRIPTS[name] ?? 'lefthook install', name);
  assert.deepEqual(Object.keys(pkg.devDependencies), EXPO_PINS, 'added in name order');
  for (const name of EXPO_PINS) assert.equal(pkg.devDependencies[name], devDependencies.pins[name], name);
  assert.deepEqual(pkg.dependencies, EXPO.dependencies, 'the app dependencies are left alone');
  assert.deepEqual(exec, [
    ['pnpm', 'install', '<app>'],
    ['pnpm', 'exec', 'expo', 'install', '@types/react', 'expo-build-properties', 'jest-expo', 'typescript', '<app>'],
  ]);
  assert.equal(log[0], 'expo app (expo is a dependency and git tracks no ios/)');
  assert.ok(log.includes('added the "check:lint" script'));
  assert.ok(log.includes(`oxlint added at ${devDependencies.pins.oxlint}`));
  assert.equal(status(log), 'sync-tooling: done');
});

test('run again it changes nothing and installs nothing, and --check agrees', () => {
  const dir = app(EXPO);
  run([], dir);
  const installed = read(dir);
  installed.devDependencies = {
    ...installed.devDependencies,
    '@types/react': '~19.2.2',
    'expo-build-properties': '~58.0.2',
    'jest-expo': '~58.0.13',
    typescript: '~6.0.3',
  };
  writeFileSync(path.join(dir, 'package.json'), `${JSON.stringify(installed, null, 2)}\n`);
  install(dir);
  const again = run([], dir);
  assert.deepEqual([again.code, again.exec, status(again.log)], [0, [], 'sync-tooling: in sync']);
  assert.deepEqual(read(dir), installed);
  const checked = run(['--check'], dir);
  assert.deepEqual([checked.code, checked.error, checked.log.at(-1)], [0, [], 'sync-tooling: in sync']);
});

test('a bare app gets neither the Expo packages, the Expo health check, nor expo install', () => {
  const dir = app(BARE);
  const { code, exec } = run([], dir);
  assert.equal(code, 0);
  const pkg = read(dir);
  assert.deepEqual(Object.keys(pkg.scripts).toSorted(), [...SHARED, 'prepare'].toSorted());
  assert.deepEqual(Object.keys(pkg.devDependencies), [
    '@biomejs/biome',
    '@commitlint/cli',
    '@commitlint/config-conventional',
    '@typescript/native',
    'knip',
    'lefthook',
    'oxlint',
  ]);
  assert.deepEqual(exec, [['pnpm', 'install', '<app>']]);
});

test('--native-stack overrides the rule, the same way the workflows input does', () => {
  const dir = app(EXPO);
  const { log } = run(['--native-stack', 'bare'], dir);
  assert.match(log[0] as string, /^bare app /);
  assert.equal(read(dir).scripts['check:expo-health'], undefined);
});

test('--check on a fresh app names every difference, changes nothing, and fails', () => {
  const dir = app(EXPO);
  const { code, error, exec } = run(['--check'], dir);
  assert.equal(code, 1);
  assert.deepEqual(read(dir), EXPO);
  assert.deepEqual(exec, []);
  assert.ok(error.includes(`the "check:lint" script is missing; the shared one is "${SHARED_SCRIPTS['check:lint']}"`));
  assert.ok(error.includes(`oxlint is missing; the shared version is ${devDependencies.pins.oxlint}`));
  assert.ok(error.includes('jest-expo is missing: expo install jest-expo'));
  // 14 scripts, the pins, 4 SDK-tied packages, 6 callers, 12 configuration files,
  // 2 ignore lines, the .mise.toml block, the Makefile and pnpm-workspace.yaml's allowBuilds.
  assert.equal(
    error.at(-1),
    `sync-tooling: ${14 + EXPO_PINS.length + 4 + 6 + 12 + 2 + 1 + 1 + 1} difference(s); run sync-tooling to apply them`,
  );
});

test("an app's own script is kept and noted, a version written another way is set, and a dependency stays where it is", () => {
  const dir = app({
    ...BARE,
    scripts: { 'check:lint': 'biome lint src' },
    dependencies: { ...BARE.dependencies, oxlint: '^1.0.0' },
    devDependencies: { knip: devDependencies.pins.knip },
  });
  const { code, log } = run([], dir);
  assert.equal(code, 0);
  const pkg = read(dir);
  assert.equal(pkg.scripts['check:lint'], 'biome lint src');
  assert.ok(
    log.includes(
      `note: the "check:lint" script is the app's own ("biome lint src"); the shared one is "${SHARED_SCRIPTS['check:lint']}"`,
    ),
  );
  assert.equal(pkg.dependencies.oxlint, devDependencies.pins.oxlint);
  assert.equal(pkg.devDependencies.oxlint, undefined);
  assert.ok(log.includes(`oxlint ^1.0.0 -> ${devDependencies.pins.oxlint}`));
  // A difference in a script alone is not a failure.
  const checked = run(['--check'], dir);
  assert.equal(checked.code, 0);
  assert.ok(checked.log.some((line) => line.startsWith('note: the "check:lint" script')));
});

test('a failed install is one line naming the command, package.json stays written, and the next run carries on', () => {
  const dir = app(EXPO);
  const failed = run([], dir, { fails: 'install' });
  assert.equal(failed.code, 1);
  assert.deepEqual(failed.error, [pnpmFailed('install')]);
  assert.equal(failed.exec.length, 1, 'expo install is not tried after it');
  assert.equal(read(dir).devDependencies.oxlint, devDependencies.pins.oxlint);
  const expoFailed = run([], dir, { fails: 'expo' });
  assert.deepEqual(expoFailed.error, [
    'sync-tooling: pnpm exec expo install @types/react expo-build-properties jest-expo typescript failed: see its output above, then run sync-tooling again',
  ]);
  assert.equal(run([], dir).code, 0);
});

test('with package.json right, it still installs a pinned package node_modules lacks, holds at another version, or cannot read', () => {
  const dir = app(BARE);
  run([], dir);
  const cases: Record<string, string>[] = [{ oxlint: '1.0.0' }, { oxlint: 'broken' }, {}];
  for (const versions of cases) {
    rmSync(path.join(dir, 'node_modules'), { recursive: true, force: true });
    if (Object.keys(versions).length > 0) install(dir, versions);
    const { code, exec, log } = run([], dir);
    assert.deepEqual(
      [code, exec, status(log)],
      [0, [['pnpm', 'install', '<app>']], 'sync-tooling: done'],
      JSON.stringify(versions),
    );
  }
  // --no-install leaves node_modules to whoever installs next, and --check reads package.json alone.
  const skipped = run(['--no-install'], dir);
  assert.deepEqual([skipped.exec, status(skipped.log)], [[], 'sync-tooling: in sync']);
  assert.equal(run(['--check'], dir).code, 0);
});

test('--no-install writes package.json, runs nothing, and says what expo install is still to add', () => {
  const dir = app(EXPO);
  const { exec, log } = run(['--no-install'], dir);
  assert.deepEqual(exec, []);
  assert.equal(read(dir).devDependencies.oxlint, devDependencies.pins.oxlint);
  const steps = log.slice(log.indexOf('next steps:') + 1);
  assert.match(steps[0] as string, /^ {2}1\. mise install: /);
  assert.equal(
    steps[1],
    '  2. pnpm install, then pnpm exec expo install @types/react expo-build-properties jest-expo typescript',
    'a numbered step, after mise install',
  );
  assert.equal(steps.at(-1), `sync-tooling: done: ${steps.length - 1} steps left`, 'the last line counts the steps');
});

test('with everything in package.json but the SDK-tied packages, it only installs those', () => {
  const dir = app(EXPO);
  run(['--no-install'], dir);
  const { exec, log } = run([], dir);
  assert.deepEqual(exec, [
    ['pnpm', 'install', '<app>'],
    ['pnpm', 'exec', 'expo', 'install', '@types/react', 'expo-build-properties', 'jest-expo', 'typescript', '<app>'],
  ]);
  assert.equal(status(log), 'sync-tooling: done');
});

test('the workflows the app calls decide the profiles: web brings Playwright and the web scripts', () => {
  const dir = app(BARE, { 'ci.yml': call('check.yml'), 'ci-web.yml': call('build-web.yml') });
  run([], dir);
  const pkg = read(dir);
  assert.equal(pkg.devDependencies['@playwright/test'], devDependencies.pins['@playwright/test']);
  assert.equal(pkg.scripts['build:web'], SHARED_SCRIPTS['build:web']);
  assert.equal(pkg.scripts['test:e2e:web'], SHARED_SCRIPTS['test:e2e:web']);
  assert.equal(pkg.scripts['test:coverage'], undefined, 'unit is not called');
});

test('a required script with no shared command is a numbered step for a human, after the rest is applied, and --check fails on it', () => {
  const dir = app(BARE, { 'ci.yml': call('test-unit.yml', '    with:\n      scripts-script: my-tests\n') });
  const { code, error, log } = run([], dir);
  assert.deepEqual([code, error], [0, []]);
  assert.ok(
    stepped(log, '"my-tests" is required and there is no shared command for it: add it to package.json by hand'),
    log.join('\n'),
  );
  assert.equal(read(dir).scripts['test:coverage'], SHARED_SCRIPTS['test:coverage']);
  assert.equal(run(['--check'], dir).code, 1);
});

test('fails without a package.json, or with one that does not parse, and on a bad argument', () => {
  const none = app(null);
  const refused = run([], none);
  assert.equal(refused.code, 1);
  assert.deepEqual(refused.error, [
    `no package.json in ${none}: sync-tooling sets up an app that exists. Start a new one from the template (gh repo create <owner>/<app> --template blinkbitcoin/react-native-mobile-template --private --clone) or with pnpm create expo-app <app>, then run sync-tooling in it`,
  ]);
  const broken = run([], app('{'));
  assert.equal(broken.code, 1);
  assert.match(broken.error[0] as string, /^\/.*package\.json is not valid JSON: /);
  const bad = run(['--nope'], scratch);
  assert.deepEqual([bad.code, bad.error], [2, ['unexpected --nope: see sync-tooling --help']]);
});

test('parseArgs reads every option and resolves --root against the working directory', () => {
  assert.deepEqual(parseArgs([], '/work'), {
    root: '/work',
    nativeStack: '',
    ref: null,
    from: null,
    checkOnly: false,
    install: true,
  });
  assert.deepEqual(
    parseArgs(['--root', 'app', '--native-stack', 'expo', '--ref', 'v0.30.0', '--check', '--no-install'], '/work'),
    {
      root: path.resolve('/work', 'app'),
      nativeStack: 'expo',
      ref: 'v0.30.0',
      from: null,
      checkOnly: true,
      install: false,
    },
  );
  assert.equal(
    parseArgs(['--native-stack', 'web'], '/work').error,
    '--native-stack takes expo or bare, not web: see sync-tooling --help',
  );
});

test('an option with no value is a bad argument, exit 2, never the next option taken as its value', () => {
  for (const option of ['--root', '--native-stack', '--ref', '--from']) {
    const message = `${option} takes a value: see sync-tooling --help`;
    assert.equal(parseArgs([option], '/work').error, message, `${option} last`);
    assert.equal(parseArgs([option, ''], '/work').error, message, `${option} empty`);
    assert.equal(parseArgs([option, '--check'], '/work').error, message, `${option} --check`);
    assert.equal(parseArgs([option, '--no-install'], '/work').error, message, `${option} --no-install`);
  }
  const dir = app(NONE);
  for (const argv of [
    ['--from', '--check'],
    ['--ref', '--no-install'],
    ['--root', '--check'],
  ]) {
    const bad = run(argv, dir);
    assert.deepEqual(
      [bad.code, bad.error, bad.exec],
      [2, [`${argv[0]} takes a value: see sync-tooling --help`], []],
      argv.join(' '),
    );
  }
  assert.equal(read(dir).devDependencies, undefined, 'package.json untouched');
});

test('plan is what main applies: nothing for an app that has it all', () => {
  const dir = app(BARE);
  run([], dir);
  install(dir);
  const changes = plan(readConsumer(dir, { ...defaultIo, tracked: () => false }), readContract(), devDependencies);
  assert.deepEqual(changes, {
    missingScripts: {},
    scriptsWithoutSharedCommand: [],
    differing: [],
    drift: [],
    missingExpoPackages: [],
    packagesNotInstalled: [],
    files: [],
    gitignore: [],
    mise: null,
    hooksNotInstalled: false,
    makefile: { text: null, foreign: false, created: false },
    loops: [],
    migration: null,
    appToolingMissing: false,
    platformFiles: { edits: [], manual: [] },
    tsconfig: [],
    runners: [],
    eslint: { files: [], packages: [], kept: [], scripts: [], configKey: false },
    prettier: { files: [], packages: [], kept: [], scripts: [], configKey: false },
    workspace: { text: null, added: [], manual: null },
  });
});

test('a bare app below the platform versions has its native files raised, and --check names each', () => {
  const dir = app(BARE);
  mkdirSync(path.join(dir, 'android'), { recursive: true });
  writeFileSync(
    path.join(dir, 'android/build.gradle'),
    'ext {\n  compileSdkVersion = 36\n  targetSdkVersion = 36\n  buildToolsVersion = "36.0.0"\n}\n',
  );
  const checked = run(['--check'], dir);
  assert.equal(checked.code, 1);
  assert.ok(
    checked.error.includes(
      `android/build.gradle is below the platform versions: sync-tooling raises the Android SDK to ${PLATFORMS.android.compileSdk} (compile and target) and build-tools ${PLATFORMS.android.buildTools}`,
    ),
    checked.error.join('\n'),
  );
  const { code, log } = run([], dir);
  assert.equal(code, 0);
  assert.ok(
    log.some((line) => line.startsWith('android/build.gradle: raised the Android SDK')),
    log.join('\n'),
  );
  assert.match(
    readFileSync(path.join(dir, 'android/build.gradle'), 'utf8'),
    new RegExp(
      `compileSdkVersion = ${PLATFORMS.android.compileSdk}\\n  targetSdkVersion = ${PLATFORMS.android.targetSdk}`,
    ),
  );
});

test('an Expo configuration without the platform versions is a step for a human: the run says how as a next step and exits 0', () => {
  const dir = app(EXPO);
  writeFileSync(path.join(dir, 'app.config.ts'), 'export default ({ config }) => config;\n');
  const { code, log } = run(['--no-install'], dir);
  assert.equal(code, 0);
  assert.ok(
    stepped(
      log,
      'app.config.ts does not apply the platform versions: export the configuration through withPlatformVersions from @blinkbitcoin/app-tooling/expo/platform-versions',
    ),
    log.join('\n'),
  );
});

/** An Expo app whose app.config.ts does not apply the platform versions yet, its SDK bundling `bundled` (null: no expo in node_modules). */
function unmigrated(bundled: Record<string, string> | null = { 'expo-build-properties': '~58.0.22' }) {
  const dir = app(EXPO);
  writeFileSync(path.join(dir, 'app.config.ts'), 'export default ({ config }) => config;\n');
  if (bundled !== null) {
    mkdirSync(path.join(dir, 'node_modules', 'expo'), { recursive: true });
    writeFileSync(path.join(dir, 'node_modules', 'expo', 'bundledNativeModules.json'), JSON.stringify(bundled));
  }
  return dir;
}
const PLATFORM_STEP = 'app.config.ts does not apply the platform versions';

test('an Expo app yet to apply the platform versions gets expo-build-properties from pnpm add at the bundled version, never Expo writing its dynamic configuration, and the steps it still owes', () => {
  const dir = unmigrated();
  const { code, error, exec, log } = run([], dir, { answers: { 'pnpm add': '+ expo-build-properties 58.0.24\n' } });
  assert.equal(code, 0, 'the sync is applied: the manual steps left are no failure');
  assert.match(log.at(-1) as string, /^sync-tooling: done: \d+ steps left$/);
  assert.deepEqual(exec, [
    ['pnpm', 'install', '<app>'],
    ['pnpm', 'exec', 'expo', 'install', '@types/react', 'jest-expo', 'typescript', '<app>'],
    ['pnpm', 'add', 'expo-build-properties@~58.0.22', '<app>'],
  ]);
  assert.deepEqual(error, [], 'the manual steps are numbered next steps, not errors');
  assert.ok(
    log.some((line) => /^ {2}\d+\. /.test(line) && line.includes(PLATFORM_STEP)),
    log.join('\n'),
  );
  assert.ok(log.includes('+ expo-build-properties 58.0.24'), 'what pnpm printed is passed through');
  assert.ok(
    log.includes(
      'expo-build-properties added at ~58.0.22, the version the Expo SDK bundles, with pnpm add: expo install would write it into a configuration that does not apply withPlatformVersions yet',
    ),
    log.join('\n'),
  );
  // Once the configuration applies the preset, expo install is back for every package.
  const migrated = unmigrated();
  writeFileSync(
    path.join(migrated, 'app.config.ts'),
    "import { withPlatformVersions } from '@blinkbitcoin/app-tooling/expo/platform-versions';\nexport default ({ config }) => withPlatformVersions(config);\n",
  );
  const synced = run([], migrated);
  assert.deepEqual([synced.code, synced.error], [0, []]);
  assert.deepEqual(synced.exec.at(-1), [
    'pnpm',
    'exec',
    'expo',
    'install',
    '@types/react',
    'expo-build-properties',
    'jest-expo',
    'typescript',
    '<app>',
  ]);
});

test("on an unmigrated app --check and --no-install never send the user to expo install for expo-build-properties, which hits Expo's own error", () => {
  const checked = run(['--check'], unmigrated());
  assert.ok(
    checked.error.includes(
      'expo-build-properties is missing: sync-tooling adds it with pnpm add at the version the Expo SDK bundles, because expo install fails on a configuration that does not apply withPlatformVersions yet',
    ),
    checked.error.join('\n'),
  );
  assert.ok(
    !checked.error.some((line) => line.includes('expo install expo-build-properties')),
    checked.error.join('\n'),
  );
  const { code, log, exec } = run(['--no-install'], unmigrated());
  assert.equal(code, 0);
  assert.deepEqual(exec, []);
  assert.ok(stepped(log, 'pnpm exec expo install @types/react jest-expo typescript'), log.join('\n'));
  assert.ok(stepped(log, 'run sync-tooling again: it adds expo-build-properties with pnpm add'), log.join('\n'));
  assert.ok(!log.some((line) => line.includes('expo install @types/react expo-build-properties')), log.join('\n'));
  // Nothing else left for expo install: the step also carries pnpm install.
  const dir = unmigrated();
  const pkg = read(dir);
  pkg.devDependencies = { ...pkg.devDependencies, '@types/react': '1.0.0', 'jest-expo': '1.0.0', typescript: '1.0.0' };
  writeFileSync(path.join(dir, 'package.json'), JSON.stringify(pkg));
  const only = run(['--no-install'], dir);
  assert.ok(
    stepped(only.log, 'pnpm install, then run sync-tooling again: it adds expo-build-properties'),
    only.log.join('\n'),
  );
});

test('a pnpm add that pnpm refuses as a trust downgrade is one line naming the package and the trustPolicyExclude fix; any other failure names the command', () => {
  const refusal = Object.assign(new Error('Command failed: pnpm add'), {
    stdout:
      'Error:   × adding a new package\n  ╰─▶ Failed to resolve dependency tree: Failed to resolve dependency: High-\n      risk trust downgrade for "expo-build-properties@58.0.24" (possible\n      package takeover)\n',
    stderr: '',
  });
  const refused = run([], unmigrated(), { answers: { 'pnpm add': refusal } });
  assert.equal(refused.code, 1);
  assert.ok(
    refused.error.some((line) => line.includes('High-\n      risk trust downgrade')),
    'pnpm said why, passed through',
  );
  assert.equal(
    refused.error.at(-1),
    'sync-tooling: pnpm refused expo-build-properties@58.0.24 as a trust downgrade: when the release is sound, add a reasoned \'expo-build-properties@58.0.24\' entry to trustPolicyExclude in pnpm-workspace.yaml (see "Trust exclusions" in the consumer guide), then run sync-tooling again',
  );
  const other = run([], unmigrated(), { answers: { 'pnpm add': new Error('Command failed: pnpm add') } });
  assert.deepEqual(
    [other.code, other.error.at(-1)],
    [
      1,
      'sync-tooling: pnpm add expo-build-properties@~58.0.22 failed: see its output above, then run sync-tooling again',
    ],
  );
  // With no Expo SDK in node_modules there is no version to add at.
  const unbundled = run([], unmigrated(null));
  assert.equal(unbundled.code, 1);
  assert.equal(
    unbundled.error.at(-1),
    'sync-tooling: node_modules/expo/bundledNativeModules.json names no version of expo-build-properties: check that pnpm install put expo there, then run sync-tooling again',
  );
  assert.ok(!unbundled.exec.some((command) => command[1] === 'add'), 'nothing is added at a guessed version');
});

test('a tsconfig.json TypeScript 7 refuses is a step for a human: --check and the run both name it, and the file is left as it is', () => {
  const dir = app(BARE);
  const tsconfig = '{ "compilerOptions": { "baseUrl": ".", "paths": { "@/*": ["src/*"] } } }\n';
  writeFileSync(path.join(dir, 'tsconfig.json'), tsconfig);
  const checked = run(['--check'], dir);
  assert.equal(checked.code, 1);
  assert.ok(
    checked.error.some((line) => line.startsWith('tsconfig.json sets baseUrl, which TypeScript 7 removed')),
    checked.error.join('\n'),
  );
  const { code, log } = run([], dir);
  assert.equal(code, 0);
  assert.ok(
    stepped(
      log,
      'tsconfig.json\'s paths entry "@/*" points at "src/*", which TypeScript 7 refuses: write it "./src/*"',
    ),
    log.join('\n'),
  );
  assert.equal(readFileSync(path.join(dir, 'tsconfig.json'), 'utf8'), tsconfig);
});

test('a caller on an older hosted macOS image is a step for a human: --check and the run both name it, and the workflow is left as it is', () => {
  const stale = call(
    'test-e2e.yml',
    "    with:\n      macos-runner: ${{ vars.WORKFLOWS_MACOS_RUNNER || 'macos-26' }}\n",
  );
  // The row is a checks row: it holds an app that calls check.yml, whose Contract job runs it.
  const checks = call('check.yml');
  const dir = app(BARE, { 'ci.yml': stale, 'checks.yml': checks });
  const checked = run(['--check'], dir);
  assert.equal(checked.code, 1);
  const named =
    "ci.yml (job a, calling test-e2e.yml) passes macos-runner: ${{ vars.WORKFLOWS_MACOS_RUNNER || 'macos-26' }}, and macos-26 is a GitHub-hosted image without Xcode";
  assert.ok(
    checked.error.some((line) => line.startsWith(named) && line.includes(': pass macos-runner: xcode-27')),
    checked.error.join('\n'),
  );
  const { code, log } = run([], dir);
  assert.equal(code, 0);
  assert.ok(stepped(log, named), log.join('\n'));
  assert.equal(readFileSync(path.join(dir, '.github', 'workflows', 'ci.yml'), 'utf8'), stale);
  const current = app(BARE, {
    'ci.yml': call('test-e2e.yml', "    with:\n      macos-runner: ${{ vars.WORKFLOWS_MACOS_RUNNER || 'xcode-27' }}\n"),
    'checks.yml': checks,
  });
  assert.ok(!run([], current).log.some((line) => line.includes('macos-runner')), 'the pinned family is not a step');
});

test('--help prints the header comment', () => {
  const { code, log } = run(['--help'], scratch);
  assert.equal(code, 0);
  assert.match(
    log.join('\n'),
    /sync-tooling \[--root DIR\] \[--native-stack expo\|bare\] \[--ref REF \| --from DIR\] \[--check\] \[--no-install\]/,
  );
});

test('runs as a program', () => {
  const dir = app(BARE);
  const result = spawnSync(process.execPath, [BIN, '--check', '--root', dir], { encoding: 'utf8' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /sync-tooling: \d+ difference\(s\)/);
});

test('an ESLint configuration is deleted and the packages only ESLint uses dropped; --check and the doctor name each first', () => {
  const io = { ...defaultIo, tracked: () => false };
  const eslintOnly = { eslint: '^9.0.0', 'eslint-config-expo': '~10.0.0', globals: '^16.0.0', '@eslint/js': '^9.0.0' };
  const dir = app({
    ...BARE,
    devDependencies: { ...eslintOnly, 'eslint-plugin-expo': devDependencies.pins['eslint-plugin-expo'] },
  });
  writeFileSync(path.join(dir, 'eslint.config.mjs'), "import globals from 'globals';\nexport default [];\n");
  writeFileSync(path.join(dir, '.eslintignore'), 'node_modules\n');
  writeFileSync(
    path.join(dir, 'package.json'),
    `${JSON.stringify({ ...read(dir), eslintConfig: { root: true } }, null, 2)}\n`,
  );
  const expected = [
    "eslint.config.mjs is an ESLint configuration, which oxlint and Biome replace: sync-tooling deletes it; carry the app's own rules to oxlint.config.mts or biome.json first",
    ".eslintignore is ESLint's ignore file, which nothing reads once ESLint is gone: sync-tooling deletes it; carry the paths it lists to oxlint.config.mts's ignorePatterns or biome.json's files.includes first",
    "package.json holds an eslintConfig, which oxlint and Biome replace: sync-tooling drops it; carry the app's own rules to oxlint.config.mts or biome.json first",
    ...Object.keys(eslintOnly).map(
      (name) =>
        `${name} is only for ESLint, which oxlint and Biome replace: sync-tooling drops it from devDependencies`,
    ),
  ];
  const checked = run(['--check'], dir);
  assert.equal(checked.code, 1);
  for (const line of expected) assert.ok(checked.error.includes(line), line);
  for (const line of expected) assert.ok(findingsOf(dir, { io }).problems.includes(line), `the doctor: ${line}`);
  assert.ok(existsSync(path.join(dir, 'eslint.config.mjs')), '--check deletes nothing');

  const { code, log } = run([], dir);
  assert.equal(code, 0);
  assert.equal(existsSync(path.join(dir, 'eslint.config.mjs')), false);
  assert.ok(log.includes('deleted eslint.config.mjs: oxlint and Biome replace ESLint'));
  assert.equal(existsSync(path.join(dir, '.eslintignore')), false);
  assert.ok(log.includes('dropped the eslintConfig key from package.json: oxlint and Biome replace ESLint'));
  const pkg = read(dir);
  assert.equal(pkg.eslintConfig, undefined);
  for (const name of Object.keys(eslintOnly)) {
    assert.equal(pkg.devDependencies[name], undefined, name);
    assert.ok(log.includes(`dropped ${name} from devDependencies: oxlint and Biome replace ESLint`), name);
  }
  assert.equal(
    pkg.devDependencies['eslint-plugin-expo'],
    devDependencies.pins['eslint-plugin-expo'],
    'the oxlint preset loads eslint-plugin-expo',
  );
  for (const line of expected) assert.ok(!findingsOf(dir, { io }).problems.includes(line), `fixed: ${line}`);
});

test('a script that still runs ESLint takes the shared command, or loses its eslint; --check and the doctor name each first', () => {
  const io = { ...defaultIo, tracked: () => false };
  const scripts = {
    'check:lint': 'biome lint . && eslint . --max-warnings=0',
    'check:format': 'eslint .',
    'fix:lint': 'biome check --write . && eslint . --fix',
    'fix:imports': 'biome check --write . && eslint . --fix',
    'lint:report': 'eslint . -f json -o eslint.json',
    start: 'expo start',
  };
  const dir = app({ ...BARE, scripts });
  const runs = (name: keyof typeof scripts) =>
    `the "${name}" script runs ESLint ("${scripts[name]}"), which oxlint and Biome replace`;
  const expected = [
    `${runs('check:lint')}: sync-tooling sets it to the shared "${SHARED_SCRIPTS['check:lint']}"`,
    `${runs('check:format')}: sync-tooling sets it to the shared "${SHARED_SCRIPTS['check:format']}"`,
    `${runs('fix:lint')}: sync-tooling sets it to the shared "${SHARED_FIX_SCRIPTS['fix:lint']}"`,
    `${runs('fix:imports')}: sync-tooling removes the ESLint command, leaving "biome check --write ."`,
    `${runs('lint:report')}: sync-tooling deletes it, as it runs nothing else`,
  ];
  const checked = run(['--check'], dir);
  assert.equal(checked.code, 1);
  for (const line of expected) assert.ok(checked.error.includes(line), line);
  const findings = findingsOf(dir, { io });
  for (const line of expected) assert.ok(findings.problems.includes(line), `the doctor: ${line}`);
  assert.ok(
    !findings.notes.some((note) => note.includes('"check:lint"')),
    "a script that runs ESLint is not noted as the app's own",
  );
  assert.deepEqual(read(dir).scripts, scripts, '--check changes nothing');

  const { code, log } = run([], dir);
  assert.equal(code, 0);
  const pkg = read(dir);
  assert.equal(pkg.scripts['check:lint'], SHARED_SCRIPTS['check:lint']);
  assert.equal(pkg.scripts['check:format'], SHARED_SCRIPTS['check:format']);
  assert.equal(
    pkg.scripts['fix:lint'],
    SHARED_FIX_SCRIPTS['fix:lint'],
    'fix:lint fixes with oxlint where it fixed with ESLint',
  );
  assert.equal(pkg.scripts['fix:imports'], 'biome check --write .');
  assert.equal(pkg.scripts['lint:report'], undefined);
  assert.equal(pkg.scripts.start, 'expo start', 'a script that does not run ESLint is left alone');
  assert.ok(
    log.includes(
      `the "check:lint" script: "${scripts['check:lint']}" -> "${SHARED_SCRIPTS['check:lint']}": oxlint and Biome replace ESLint`,
    ),
  );
  assert.ok(
    log.includes(
      `the "fix:lint" script: "biome check --write . && eslint . --fix" -> "${SHARED_FIX_SCRIPTS['fix:lint']}": oxlint and Biome replace ESLint`,
    ),
  );
  assert.ok(
    log.includes(
      'the "fix:imports" script: "biome check --write . && eslint . --fix" -> "biome check --write .": oxlint and Biome replace ESLint',
    ),
  );
  assert.ok(log.includes('deleted the "lint:report" script ("eslint . -f json -o eslint.json"): it ran only ESLint'));
  const synced = findingsOf(dir, { io });
  for (const line of expected) assert.ok(!synced.problems.includes(line), `fixed: ${line}`);
});

test('an ESLint configuration alone is deleted, and globals stays while another file imports it', () => {
  const dir = app({ ...BARE, devDependencies: { globals: '^16.0.0' } });
  writeFileSync(path.join(dir, 'eslint.config.js'), "module.exports = require('globals');\n");
  writeFileSync(path.join(dir, 'browser.mjs'), "import globals from 'globals';\n");
  const one = run(['--check'], dir);
  assert.ok(one.log.includes('note: globals stays in package.json: browser.mjs imports it'));
  writeFileSync(path.join(dir, 'worker.mjs'), "import globals from 'globals';\n");
  const { code, log } = run([], dir);
  assert.equal(code, 0);
  assert.ok(log.includes('note: globals stays in package.json: browser.mjs, worker.mjs import it'));
  assert.equal(existsSync(path.join(dir, 'eslint.config.js')), false);
  assert.equal(read(dir).devDependencies.globals, '^16.0.0');
});

test('a Prettier configuration is deleted and the packages only Prettier uses dropped; --check and the doctor name each first', () => {
  const io = { ...defaultIo, tracked: () => false };
  const prettierOnly = {
    prettier: '2.8.8',
    'prettier-plugin-organize-imports': '^4.0.0',
    '@trivago/prettier-plugin-sort-imports': '^5.0.0',
  };
  const dir = app({
    ...BARE,
    devDependencies: { ...prettierOnly, 'eslint-plugin-expo': devDependencies.pins['eslint-plugin-expo'] },
  });
  writeFileSync(path.join(dir, '.prettierrc.js'), 'module.exports = { singleQuote: true };\n');
  writeFileSync(path.join(dir, 'prettier.config.mjs'), 'export default {};\n');
  writeFileSync(path.join(dir, '.prettierignore'), 'ios\n');
  writeFileSync(
    path.join(dir, 'package.json'),
    `${JSON.stringify({ ...read(dir), prettier: { semi: false } }, null, 2)}\n`,
  );
  const expected = [
    ".prettierrc.js is a Prettier configuration, which Biome replaces: sync-tooling deletes it; carry the app's own formatting options to biome.json first",
    "prettier.config.mjs is a Prettier configuration, which Biome replaces: sync-tooling deletes it; carry the app's own formatting options to biome.json first",
    ".prettierignore is Prettier's ignore file, which nothing reads once Prettier is gone: sync-tooling deletes it; carry the paths it lists to biome.json's formatter.includes first",
    "package.json holds a prettier key, which Biome replaces: sync-tooling drops it; carry the app's own formatting options to biome.json first",
    ...Object.keys(prettierOnly).map(
      (name) => `${name} is only for Prettier, which Biome replaces: sync-tooling drops it from devDependencies`,
    ),
  ];
  const checked = run(['--check'], dir);
  assert.equal(checked.code, 1);
  for (const line of expected) assert.ok(checked.error.includes(line), line);
  for (const line of expected) assert.ok(findingsOf(dir, { io }).problems.includes(line), `the doctor: ${line}`);
  assert.ok(existsSync(path.join(dir, '.prettierrc.js')), '--check deletes nothing');

  const { code, log } = run([], dir);
  assert.equal(code, 0);
  for (const file of ['.prettierrc.js', 'prettier.config.mjs', '.prettierignore']) {
    assert.equal(existsSync(path.join(dir, file)), false, file);
    assert.ok(log.includes(`deleted ${file}: Biome replaces Prettier`), file);
  }
  assert.ok(log.includes('dropped the prettier key from package.json: Biome replaces Prettier'));
  const pkg = read(dir);
  assert.equal(pkg.prettier, undefined);
  for (const name of Object.keys(prettierOnly)) {
    assert.equal(pkg.devDependencies[name], undefined, name);
    assert.ok(log.includes(`dropped ${name} from devDependencies: Biome replaces Prettier`), name);
  }
  for (const line of expected) assert.ok(!findingsOf(dir, { io }).problems.includes(line), `fixed: ${line}`);
});

test('a script that still runs Prettier takes the shared command, or loses its prettier; one that runs ESLint too loses both; --check and the doctor name each first', () => {
  const io = { ...defaultIo, tracked: () => false };
  const scripts = {
    'check:format': 'prettier --check .',
    format: 'prettier --write .',
    'fix:imports': 'biome check --write . && prettier --write .',
    lint: 'eslint . && prettier --check .',
    start: 'expo start',
  };
  const dir = app({ ...BARE, scripts });
  const runs = (name: keyof typeof scripts, have: string = scripts[name]) =>
    `the "${name}" script runs Prettier ("${have}"), which Biome replaces`;
  const expected = [
    `${runs('check:format')}: sync-tooling sets it to the shared "${SHARED_SCRIPTS['check:format']}"`,
    `${runs('format')}: sync-tooling deletes it, as it runs nothing else`,
    `${runs('fix:imports')}: sync-tooling removes the Prettier command, leaving "biome check --write ."`,
    // ESLint's rewrite comes first, and Prettier's reads what it leaves.
    'the "lint" script runs ESLint ("eslint . && prettier --check ."), which oxlint and Biome replace: sync-tooling removes the ESLint command, leaving "prettier --check ."',
    `${runs('lint', 'prettier --check .')}: sync-tooling deletes it, as it runs nothing else`,
  ];
  const checked = run(['--check'], dir);
  assert.equal(checked.code, 1);
  for (const line of expected) assert.ok(checked.error.includes(line), line);
  const findings = findingsOf(dir, { io });
  for (const line of expected) assert.ok(findings.problems.includes(line), `the doctor: ${line}`);
  assert.ok(
    !findings.notes.some((note) => note.includes('"check:format"')),
    "a script that runs Prettier is not noted as the app's own",
  );
  assert.deepEqual(read(dir).scripts, scripts, '--check changes nothing');

  const { code, log } = run([], dir);
  assert.equal(code, 0);
  const pkg = read(dir);
  assert.equal(pkg.scripts['check:format'], SHARED_SCRIPTS['check:format']);
  assert.equal(pkg.scripts.format, undefined);
  assert.equal(pkg.scripts['fix:imports'], 'biome check --write .');
  assert.equal(pkg.scripts.lint, undefined);
  assert.equal(pkg.scripts.start, 'expo start', 'a script that does not run Prettier is left alone');
  assert.ok(
    log.includes(
      `the "check:format" script: "prettier --check ." -> "${SHARED_SCRIPTS['check:format']}": Biome replaces Prettier`,
    ),
  );
  assert.ok(log.includes('deleted the "format" script ("prettier --write ."): it ran only Prettier'));
  assert.ok(
    log.includes(
      'the "fix:imports" script: "biome check --write . && prettier --write ." -> "biome check --write .": Biome replaces Prettier',
    ),
  );
  assert.ok(
    log.includes(
      'the "lint" script: "eslint . && prettier --check ." -> "prettier --check .": oxlint and Biome replace ESLint',
    ),
  );
  assert.ok(log.includes('deleted the "lint" script ("prettier --check ."): it ran only Prettier'));
  const synced = findingsOf(dir, { io });
  for (const line of expected) assert.ok(!synced.problems.includes(line), `fixed: ${line}`);
});

test('a Prettier configuration alone is deleted, and prettier stays while another file imports it', () => {
  const dir = app({ ...BARE, devDependencies: { prettier: '^3.0.0' } });
  writeFileSync(path.join(dir, '.prettierrc'), '{}\n');
  writeFileSync(path.join(dir, 'codegen.mjs'), "import { format } from 'prettier';\n");
  const { code, log } = run([], dir);
  assert.equal(code, 0);
  assert.ok(log.includes('note: prettier stays in package.json: codegen.mjs imports it'));
  assert.equal(existsSync(path.join(dir, '.prettierrc')), false);
  assert.equal(read(dir).devDependencies.prettier, '^3.0.0');
});

test('syncFindings is what --check reports, for the doctor: problems, notes, or nothing without a package.json', () => {
  const io = { ...defaultIo, tracked: () => false };
  assert.equal(syncFindings(app(null), { io }), null);
  const dir = app({ ...BARE, scripts: { 'check:lint': 'biome lint src' } });
  const before = findingsOf(dir, { io });
  assert.ok(before.problems.includes(`oxlint is missing; the shared version is ${devDependencies.pins.oxlint}`));
  assert.deepEqual(before.notes, [
    `the "check:lint" script is the app's own ("biome lint src"); the shared one is "${SHARED_SCRIPTS['check:lint']}"`,
  ]);
  const checked = run(['--check'], dir);
  assert.deepEqual(checked.error.slice(0, -1), before.problems, '--check prints the same lines');
  run([], dir);
  assert.deepEqual(findingsOf(dir, { io }).problems, []);
  const broken = findingsOf(app('{'), { io });
  assert.equal(broken.problems.length, 1);
  assert.match(broken.problems[0] as string, /package\.json is not valid JSON/);
});

test("an app's own files are left alone, the rest created, and .gitignore and .mise.toml brought in line", () => {
  const dir = app({ ...BARE, scripts: { prepare: 'patch-package' } });
  const own = '{ "extends": "@react-native/typescript-config" }\n';
  writeFileSync(path.join(dir, 'tsconfig.json'), own);
  writeFileSync(path.join(dir, '.gitignore'), 'node_modules/\n/.workflows\n');
  writeFileSync(path.join(dir, '.mise.toml'), '[tools]\nnode = "24"\ntypos = "1.0.0"\n');
  const { code, log } = run(['--no-install'], dir);
  assert.equal(code, 0);
  const text = (name: string) => readFileSync(path.join(dir, name), 'utf8');
  assert.equal(text('tsconfig.json'), own, 'an existing file is the app');
  assert.ok(!log.includes('created tsconfig.json'));
  assert.ok(log.includes('created oxlint.config.mts') && log.includes('created lefthook.yml'));
  assert.equal(
    text('oxlint.config.mts'),
    readFileSync(new URL('../../sync/files/bare/oxlint.config.mts', import.meta.url), 'utf8'),
  );
  assert.ok(log.includes('.gitignore: added /.claude/worktrees/'));
  assert.match(text('.gitignore'), /^node_modules\/\n\/\.workflows\n\n# .*\n\/\.claude\/worktrees\/\n$/);
  assert.ok(log.includes(".mise.toml: typos moved into that block from the app's own lines"));
  assert.doesNotMatch(text('.mise.toml'), /1\.0\.0/);
  assert.equal(read(dir).scripts.prepare, 'patch-package', "the app's prepare is its own");
  assert.ok(
    log.includes(
      'note: the "prepare" script is the app\'s own and does not run lefthook install, so the git hooks are not installed: add it',
    ),
  );
  // Applied, only the note is left, and a note is not a difference.
  const checked = run(['--check'], dir);
  assert.deepEqual([checked.code, checked.error], [0, []]);
});

test('--check names a missing starter, an ignore line and the .mise.toml block', () => {
  const dir = app(BARE);
  const { error } = run(['--check'], dir);
  assert.ok(error.includes('oxlint.config.mts is missing; the shared starter is sync/files/bare/oxlint.config.mts'));
  assert.ok(error.includes('.gitignore does not ignore .workflows/'));
  assert.ok(
    error.includes(
      '.mise.toml does not hold the shared tools at their pinned versions, between # app-tooling:start and # app-tooling:end',
    ),
  );
  assert.ok(!error.some((line) => line.startsWith('jest.config.ts')), 'a bare app keeps its own Jest');
});

// --- the CI callers and the Makefile -------------------------------------------

const text = (dir: string, name: string) => readFileSync(path.join(dir, name), 'utf8');

test('a fresh app gets the callers, which bring their profiles in the same run: the security settings with ci-security.yml', () => {
  const dir = app(BARE);
  rmSync(path.join(dir, '.github'), { recursive: true });
  const { code, log } = run(['--no-install'], dir);
  assert.equal(code, 0);
  for (const name of [
    'ci.yml',
    'ci-code-scanning.yml',
    'ci-dependency-age.yml',
    'pr-title.yml',
    'pr-closed.yml',
    'ci-security.yml',
  ])
    assert.ok(log.includes(`created .github/workflows/${name}`), name);
  const starterCi = readFileSync(new URL('../../sync/files/bare/workflows/ci.yml', import.meta.url), 'utf8');
  assert.equal(
    text(dir, '.github/workflows/ci.yml'),
    withoutE2e(starterCi),
    "at the starters' release pin with no caller to follow, and no E2E job while .maestro/ holds no flow",
  );
  assert.ok(log.includes('created security-settings.json'));
  assert.equal(
    text(dir, 'security-settings.json'),
    readFileSync(new URL('../../security-settings.json', import.meta.url), 'utf8'),
  );
  // With a flow, the caller is the starter as it is, E2E job and all.
  const flows = app(BARE);
  rmSync(path.join(flows, '.github'), { recursive: true });
  mkdirSync(path.join(flows, '.maestro'));
  writeFileSync(path.join(flows, '.maestro', 'launch.yaml'), 'appId: ${APP_ID}\n---\n- launchApp\n');
  assert.equal(run(['--no-install'], flows).code, 0);
  assert.equal(text(flows, '.github/workflows/ci.yml'), starterCi);
});

test('it ends with the next steps the app as it now is asks for, and doctor and check-contract to confirm', () => {
  const dir = app(EXPO);
  rmSync(path.join(dir, '.github'), { recursive: true });
  const { code, log } = run(['--no-install'], dir);
  assert.equal(code, 0);
  const steps = log.slice(log.indexOf('next steps:') + 1);
  assert.match(steps[0] as string, /^ {2}1\. mise install: /, '.mise.toml was written');
  const variables = steps.find((step) => step.includes('the repository variables and secrets each caller reads'));
  assert.ok(
    variables?.includes('\n     ci-security.yml (no secret)\n       variable SECURITY_ENABLED: optional'),
    variables,
  );
  assert.ok(!variables?.includes('E2E_IOS'), 'E2E_IOS went with the E2E job');
  assert.ok(steps.some((step) => step.includes('GitHub setting: exempt the gh-pages branch')));
  assert.ok(steps.some((step) => step.includes('E2E is off: no caller runs it while .maestro/ holds no Maestro flow')));
  assert.ok(
    steps.some(
      (step) =>
        step.includes('to release, the files sync-tooling does not create') && step.includes('fastlane/Fastfile ('),
    ),
  );
  assert.match(steps.at(-2) as string, /^ {2}\d+\. confirm: pnpm exec doctor, then pnpm exec check-contract/);
  // Run again, nothing is written: no mise step, the rest unchanged.
  const again = run(['--no-install'], dir);
  const rest = again.log.slice(again.log.indexOf('next steps:') + 1);
  assert.equal(rest.length, steps.length - 1);
  assert.ok(!rest.some((step) => step.includes('mise install')));
});

test("the callers it creates follow the ref the app's own callers pin, and skip a workflow the app already calls", () => {
  const sha = 'c'.repeat(40);
  const own = `jobs:\n  checks:\n    uses: blinkbitcoin/shared-workflows/.github/workflows/check.yml@${sha} # v0.30.0\n`;
  const dir = app(BARE, { 'checks.yml': own });
  const { log } = run(['--no-install'], dir);
  assert.ok(
    !log.includes('created .github/workflows/ci.yml'),
    'ci.yml calls check.yml, which checks.yml already calls',
  );
  const codeql = text(dir, '.github/workflows/ci-code-scanning.yml');
  assert.match(codeql, new RegExp(`check-code-scanning\\.yml@${sha} # v0\\.30\\.0$`, 'm'));
  assert.equal(text(dir, '.github/workflows/checks.yml'), own);
});

test('a fresh app gets a Makefile with the include and the gates CI runs for it; a bare app has no Expo health gate', () => {
  for (const [pkg, expo] of [
    [EXPO, true],
    [BARE, false],
  ] as const) {
    const dir = app(pkg);
    const { log } = run(['--no-install'], dir);
    assert.ok(log.includes('created Makefile'));
    const makefile = text(dir, 'Makefile');
    assert.ok(makefile.split('\n').includes('include node_modules/@blinkbitcoin/app-tooling/sync/app.mk'));
    const check = makefile.split('\n').find((line) => line.startsWith('check: '));
    assert.equal(check?.includes(' check-expo-health '), expo, check);
    assert.match(makefile, /^ci: check test-coverage test-scripts ## /m);
  }
});

test('the Makefile block follows the callers: a gate switched off leaves it, and --check names a stale block', () => {
  const dir = app(BARE);
  run(['--no-install'], dir);
  const before = text(dir, 'Makefile');
  assert.match(before, /^check: .* check-licenses .*##/m);
  writeFileSync(
    path.join(dir, '.github', 'workflows', 'ci.yml'),
    call('check.yml', '    with:\n      native-stack: bare\n      licenses: false\n'),
  );
  const checked = run(['--check', '--no-install'], dir);
  assert.ok(
    checked.error.includes(
      'the Makefile does not hold the gates CI runs for this app, between # app-tooling:start and # app-tooling:end',
    ),
  );
  const { log } = run(['--no-install'], dir);
  assert.ok(log.includes('Makefile: the gates CI runs written between # app-tooling:start and # app-tooling:end'));
  assert.doesNotMatch(text(dir, 'Makefile'), / check-licenses /);
  assert.match(text(dir, 'Makefile'), /^ci: check ## /m, 'no unit caller, no unit gates');
});

test("a Makefile without the include is the app's own: left alone, with a note saying how to adopt the shared one", () => {
  const dir = app(BARE);
  writeFileSync(path.join(dir, 'Makefile'), 'check: ## Mine\n\ttrue\n');
  const { log } = run(['--no-install'], dir);
  assert.equal(text(dir, 'Makefile'), 'check: ## Mine\n\ttrue\n');
  assert.ok(
    log.includes(
      'note: the Makefile is the app\'s own and does not include the shared targets: put "include node_modules/@blinkbitcoin/app-tooling/sync/app.mk" at its top, delete the targets that file defines, and run sync-tooling',
    ),
  );
  assert.equal(run(['--check', '--no-install'], dir).code, 0, 'a note, not a difference');
});

test('a script that runs a shared target which runs it back is set to the shared command, or, with none, left to the app', () => {
  const dir = app({
    ...BARE,
    scripts: { 'check:docs': 'make check-docs', test: 'make test-unit', 'check:ci': 'make check-ci' },
  });
  const checked = run(['--check', '--no-install'], dir);
  assert.ok(
    checked.error.includes(
      'the "check:docs" script runs "make check-docs", which sync/app.mk runs back as pnpm check:docs; the shared one is "check-docs"',
    ),
  );
  assert.ok(
    checked.error.includes(
      'the "test" script runs "make test-unit", which sync/app.mk runs back as pnpm test: give it a command of its own',
    ),
  );
  assert.ok(
    !checked.log.some((line) => line.includes('"check:docs" script is the app\'s own')),
    'a loop is not a difference of taste',
  );
  const { code, log, error } = run(['--no-install'], dir);
  assert.deepEqual([code, error], [0, []], 'the loop it cannot fix is a step, not a failure');
  assert.ok(
    stepped(
      log,
      'the "test" script runs "make test-unit", which sync/app.mk runs back as pnpm test: give it a command of its own',
    ),
    log.join('\n'),
  );
  assert.ok(
    log.includes(
      'set the "check:docs" script to the shared "check-docs": "make check-docs" looped through sync/app.mk',
    ),
  );
  const scripts = read(dir).scripts;
  assert.deepEqual(
    [scripts['check:docs'], scripts.test, scripts['check:ci']],
    ['check-docs', 'make test-unit', 'make check-ci'],
    'check-ci runs commands, not the script',
  );
});

test("a looping script is no loop while the Makefile is the app's own", () => {
  const dir = app({ ...BARE, scripts: { 'check:docs': 'make check-docs' } });
  writeFileSync(path.join(dir, 'Makefile'), 'check-docs: ## Docs\n\tcheck-docs\n');
  run(['--no-install'], dir);
  assert.equal(read(dir).scripts['check:docs'], 'make check-docs');
});

// --- moving to pnpm ------------------------------------------------------------

const PNPM = { 'pnpm --version': '12.3.4\n' };
const exists = (dir: string, name: string) => {
  try {
    readFileSync(path.join(dir, name));
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EISDIR';
  }
};

test('an npm app moves to pnpm: packageManager and scripts first, then pnpm import, then the old lockfile and node_modules go', () => {
  const dir = app({ ...BARE, scripts: { build: 'npm run tsc && npx tsc', add: 'yarn add x' }, workspaces: ['apps/*'] });
  writeFileSync(path.join(dir, 'package-lock.json'), '{}');
  install(dir);
  const { code, log, exec } = run(['--no-install'], dir, { answers: PNPM });
  assert.equal(code, 0);
  assert.deepEqual(exec.slice(0, 2), [
    ['pnpm', '--version', '<app>'],
    ['pnpm', 'import', '<app>'],
  ]);
  assert.ok(
    log.includes(
      'moved from npm to pnpm 12.3.4: pnpm-lock.yaml imported from it; removed package-lock.json, node_modules',
    ),
  );
  assert.ok(log.includes('the "build" script: "npm run tsc && npx tsc" -> "pnpm tsc && pnpm exec tsc"'));
  assert.ok(log.includes('the workspaces moved into pnpm-workspace.yaml'));
  assert.ok(log.includes('note: the "add" script still calls another package manager ("yarn add x"): make it pnpm\'s'));
  const pkg = read(dir);
  assert.equal(pkg.packageManager, 'pnpm@12.3.4');
  assert.equal(pkg.workspaces, undefined);
  assert.equal(
    text(dir, 'pnpm-workspace.yaml'),
    "packages:\n  - 'apps/*'\nallowBuilds:\n  '@parcel/watcher': true\n  lefthook: true\n",
    'the workspaces, then the build scripts the shared tooling needs',
  );
  assert.ok(!exists(dir, 'package-lock.json') && !exists(dir, 'node_modules'));
  assert.equal(status(log), 'sync-tooling: done', 'and the rest of the sync ran on the moved app');
});

test('--check names the move and changes nothing', () => {
  const dir = app(BARE);
  writeFileSync(path.join(dir, 'yarn.lock'), '');
  const { code, error, exec } = run(['--check'], dir);
  assert.equal(code, 1);
  assert.ok(error.includes('the app is on yarn (yarn.lock): sync-tooling moves it to pnpm'));
  assert.deepEqual(exec, []);
  assert.ok(exists(dir, 'yarn.lock'));
  assert.equal(
    findingsOf(dir, { io: { ...defaultIo, tracked: () => false } }).packageManager,
    'yarn',
    'for the doctor',
  );
  const named = app({ ...BARE, packageManager: 'yarn@4.5.0' });
  assert.ok(run(['--check'], named).error.includes('the app is on yarn: sync-tooling moves it to pnpm'));
});

test('a bun app is resolved afresh by the install, and a stale lockfile beside pnpm-lock.yaml just goes', () => {
  const bun = app(BARE);
  writeFileSync(path.join(bun, 'bun.lock'), '');
  const moved = run(['--no-install'], bun, { answers: PNPM });
  assert.ok(
    moved.log.includes(
      'moved from bun to pnpm 12.3.4: pnpm-lock.yaml written by the install; removed bun.lock, node_modules',
    ),
  );
  assert.ok(moved.log.some((line) => line.startsWith("note: bun's lockfile has no importer")));
  assert.ok(!moved.exec.some((command) => command[1] === 'import'));
  const stale = app(BARE);
  writeFileSync(path.join(stale, 'pnpm-lock.yaml'), '');
  writeFileSync(path.join(stale, 'package-lock.json'), '{}');
  install(stale);
  const kept = run(['--no-install'], stale, { answers: PNPM });
  assert.ok(kept.log.includes('moved from npm to pnpm 12.3.4: pnpm-lock.yaml kept; removed package-lock.json'));
  assert.ok(exists(stale, 'node_modules') && exists(stale, 'pnpm-lock.yaml'));
});

test('a move that cannot run pnpm, or whose import fails, stops with the old lockfile still there for the next run', () => {
  const dir = app(BARE);
  writeFileSync(path.join(dir, 'package-lock.json'), '{}');
  const noPnpm = run([], dir, { answers: { 'pnpm --version': new Error('spawn pnpm ENOENT') } });
  assert.deepEqual(
    [noPnpm.code, noPnpm.error],
    [
      1,
      [
        "sync-tooling: the app is on npm and pnpm does not run: install it (mise install, or corepack enable pnpm when the app has no packageManager that names another manager; sync-tooling already runs pnpm with COREPACK_ENABLE_STRICT=0, so corepack's refusal is not the cause), then run sync-tooling again",
      ],
    ],
  );
  assert.equal(read(dir).packageManager, undefined, 'nothing written');
  const failed = run([], dir, { answers: PNPM, fails: 'import' });
  assert.deepEqual(
    [failed.code, failed.error],
    [
      1,
      [
        'sync-tooling: pnpm import failed: see its output above; package-lock.json is still there, so run sync-tooling again',
      ],
    ],
  );
  assert.ok(exists(dir, 'package-lock.json'));
  assert.equal(read(dir).packageManager, 'pnpm@12.3.4');
  const again = run(['--no-install'], dir, { answers: PNPM });
  assert.equal(again.code, 0);
  assert.ok(
    again.log.some((line) => line.startsWith('moved from npm to pnpm 12.3.4')),
    'the next run picks the move up again',
  );
});

// --- the bootstrap and the callers' pin -------------------------------------------

const RELEASE = 'e'.repeat(40);
const LISTING = `${RELEASE}\trefs/tags/v0\n${RELEASE}\trefs/tags/v0.31.0\n${'f'.repeat(40)}\trefs/heads/main\n`;
const GIT = { 'git ls-remote': LISTING };
const SPEC = (commit: string) => `github:blinkbitcoin/shared-workflows#${commit}&path:/packages/app-tooling`;
const NONE = { name: 'app', dependencies: { 'react-native': '0.85.3' } };

test('without the package it is added at the commit v0 names, installed, and the installed copy takes over', () => {
  const dir = app(NONE);
  const { code, log, exec } = run(['--native-stack', 'bare'], dir, { answers: GIT });
  assert.equal(code, 0);
  assert.deepEqual(exec, [
    ['git', 'ls-remote', '--tags', '--heads', 'https://github.com/blinkbitcoin/shared-workflows.git', undefined],
    ['pnpm', 'install', '<app>'],
    ['pnpm', 'exec', 'sync-tooling', '--root', dir, '--native-stack', 'bare', '<app>'],
  ]);
  assert.deepEqual(log, [
    `added @blinkbitcoin/app-tooling at ${RELEASE} (v0.31.0)`,
    'pnpm-workspace.yaml: allowed the build scripts of @parcel/watcher, lefthook (allowBuilds), which pnpm 12 refuses to install without',
  ]);
  assert.equal(
    text(dir, 'pnpm-workspace.yaml'),
    "allowBuilds:\n  '@parcel/watcher': true\n  lefthook: true\n",
    'before the install, which would refuse them',
  );
  assert.equal(read(dir).devDependencies['@blinkbitcoin/app-tooling'], SPEC(RELEASE));
  assert.ok(!exists(dir, 'Makefile'), "the rest is the installed copy's to do");
});

test('--ref picks another commit; with --no-install this run goes on, and the callers it creates call that commit', () => {
  const dir = app(NONE);
  rmSync(path.join(dir, '.github'), { recursive: true });
  const { code, log } = run(['--ref', RELEASE, '--no-install'], dir, { answers: GIT });
  assert.equal(code, 0);
  assert.ok(log.includes(`added @blinkbitcoin/app-tooling at ${RELEASE} (v0.31.0)`));
  assert.match(text(dir, '.github/workflows/ci.yml'), new RegExp(`check\\.yml@${RELEASE} # v0\\.31\\.0$`, 'm'));
  assert.ok(log.includes('created Makefile'));
});

test("a commit with no release tag leaves the new callers at the starters' release pin with a note, and so does a git that cannot list", () => {
  const mainCommit = 'f'.repeat(40);
  const starterPin = '3ec826bdaf20eaed38774915bd9924ca447c9538 # v0.34.0';
  const dir = app({ ...NONE, devDependencies: { '@blinkbitcoin/app-tooling': SPEC(mainCommit) } });
  const untagged = run(['--no-install'], dir, { answers: GIT });
  assert.ok(
    untagged.log.includes(
      `note: no release tag is at ${mainCommit}, so the new CI callers keep the starters' pin, ${starterPin}; pin them to a release with its # vX.Y.Z`,
    ),
  );
  assert.match(text(dir, '.github/workflows/ci.yml'), new RegExp(`check\\.yml@${starterPin}$`, 'm'));
  assert.doesNotMatch(text(dir, '.github/workflows/ci.yml'), /@v0\b/, 'no call is left at a tag the contract refuses');
  const offline = app({ ...NONE, devDependencies: { '@blinkbitcoin/app-tooling': SPEC(mainCommit) } });
  const failed = run(['--no-install'], offline, { answers: { 'git ls-remote': new Error('Could not resolve host') } });
  assert.ok(
    failed.log.includes(
      `note: git ls-remote failed, so the new CI callers keep the starters' pin, ${starterPin}; pin them to ${mainCommit} with its # vX.Y.Z`,
    ),
  );
  assert.match(text(offline, '.github/workflows/ci.yml'), new RegExp(`check\\.yml@${starterPin}$`, 'm'));
  // A package at a tag, not a commit, asks git nothing.
  const tagged = app({ ...NONE, devDependencies: { '@blinkbitcoin/app-tooling': SPEC('v0') } });
  assert.ok(!run(['--no-install'], tagged).exec.some(([cmd]) => cmd === 'git'));
});

test("callers already there decide the new callers' ref, so git is not asked", () => {
  const dir = app(
    { ...NONE, devDependencies: { '@blinkbitcoin/app-tooling': SPEC(RELEASE) } },
    { 'ci.yml': call('check.yml') },
  );
  const { exec } = run(['--no-install'], dir);
  assert.ok(!exec.some(([cmd]) => cmd === 'git'));
  assert.match(
    text(dir, '.github/workflows/ci-code-scanning.yml'),
    /@v0$/m,
    "a bare ref replaces the starters' pin and its # vX.Y.Z, and adds no comment",
  );
});

test('the bootstrap fails, saying why, on a git that cannot list, a ref that is not there, and a failed install or hand-off', () => {
  const offline = run([], app(NONE), { answers: { 'git ls-remote': new Error('fatal: unable to access\nmore') } });
  assert.deepEqual(
    [offline.code, offline.error],
    [
      1,
      [
        'sync-tooling: git ls-remote failed, so @blinkbitcoin/app-tooling cannot be added at v0: fatal: unable to access',
      ],
    ],
  );
  const missing = run(['--ref', 'v9'], app(NONE), { answers: GIT });
  assert.deepEqual(
    [missing.code, missing.error],
    [1, ['sync-tooling: v9 is no tag, branch or commit of blinkbitcoin/shared-workflows']],
  );
  const noInstall = run([], app(NONE), { answers: GIT, fails: 'install' });
  assert.deepEqual([noInstall.code, noInstall.error], [1, [pnpmFailed('install')]]);
  const handOff = run([], app(NONE), { answers: GIT, fails: 'sync-tooling' });
  assert.deepEqual(
    [handOff.code, handOff.error],
    [1, ['sync-tooling: pnpm exec sync-tooling failed: see its output above, then run sync-tooling again']],
  );
});

test('--check names a missing package and asks git nothing', () => {
  const { code, error, exec } = run(['--check'], app(NONE));
  assert.equal(code, 1);
  assert.equal(
    error[0],
    '@blinkbitcoin/app-tooling is not a dependency: sync-tooling adds it at the commit the workflows call shared-workflows at (the commit v0 names when they call none, or the one --ref names)',
  );
  assert.deepEqual(exec, []);
});

test('a branch is added at its commit without a release tag, and a pnpm app that only names yarn just changes its field', () => {
  const dir = app(NONE);
  const { log } = run(['--ref', 'main', '--no-install'], dir, { answers: GIT });
  assert.ok(log.includes(`added @blinkbitcoin/app-tooling at ${'f'.repeat(40)}`));
  const named = app({ ...BARE, packageManager: 'yarn@4.5.0' });
  writeFileSync(path.join(named, 'pnpm-lock.yaml'), '');
  const moved = run(['--no-install'], named, { answers: PNPM });
  assert.ok(moved.log.includes('moved from yarn to pnpm 12.3.4: pnpm-lock.yaml kept; removed nothing'));
  assert.equal(read(named).packageManager, 'pnpm@12.3.4');
});

test("pnpm-workspace.yaml's allowBuilds: the shared entries added once, an inline map left to a human, and a bootstrap over an allowing file writes nothing", () => {
  const dir = app(BARE);
  writeFileSync(path.join(dir, 'pnpm-workspace.yaml'), 'allowBuilds: { esbuild: true }\n');
  const inline = run(['--no-install'], dir);
  const manual =
    "pnpm-workspace.yaml writes allowBuilds inline: add '@parcel/watcher': true, lefthook: true to it by hand, or pnpm refuses the install";
  assert.ok(stepped(inline.log, manual), inline.log.join('\n'));
  assert.equal(text(dir, 'pnpm-workspace.yaml'), 'allowBuilds: { esbuild: true }\n');
  const allowing = app(NONE);
  const yaml = "allowBuilds:\n  '@parcel/watcher': true\n  lefthook: false\n";
  writeFileSync(path.join(allowing, 'pnpm-workspace.yaml'), yaml);
  const booted = run(['--native-stack', 'bare'], allowing, { answers: GIT });
  assert.deepEqual([booted.code, booted.log], [0, [`added @blinkbitcoin/app-tooling at ${RELEASE} (v0.31.0)`]]);
  assert.equal(text(allowing, 'pnpm-workspace.yaml'), yaml, "the app's own false stands");
});

test('a copy installed from before sync-tooling is re-pinned at --ref; when that copy has none either, the run stops saying so instead of a "Command not found"', () => {
  const dir = app({
    name: 'app',
    dependencies: { 'react-native': '0.85.3', '@blinkbitcoin/app-tooling': SPEC('a'.repeat(40)) },
  });
  const old = (bin: Record<string, string>) => {
    mkdirSync(path.join(dir, 'node_modules', '@blinkbitcoin', 'app-tooling'), { recursive: true });
    writeFileSync(
      path.join(dir, 'node_modules', '@blinkbitcoin', 'app-tooling', 'package.json'),
      JSON.stringify({ version: '0.11.0', bin }),
    );
  };
  old({ doctor: 'bin/doctor.mjs' });
  const stopped = run(['--native-stack', 'bare'], dir, { answers: GIT });
  assert.equal(stopped.code, 1);
  assert.equal(stopped.log[0], `pinned @blinkbitcoin/app-tooling at ${RELEASE} (v0.31.0)`);
  assert.equal(
    read(dir).dependencies['@blinkbitcoin/app-tooling'],
    SPEC(RELEASE),
    'moved where it was, in dependencies',
  );
  assert.deepEqual(stopped.error, [
    'sync-tooling: the installed @blinkbitcoin/app-tooling 0.11.0 predates sync-tooling, so pnpm exec finds no sync-tooling; v0 is such a copy: run sync-tooling with --ref and the commit of shared-workflows v0.31.0 or later, the first release that has it',
  ]);
  assert.ok(!stopped.exec.some((command) => command.includes('sync-tooling')), 'no hand-off to a copy without it');
  const found = findingsOf(dir, { io: { ...defaultIo, tracked: () => false } });
  assert.equal(found.predates, '0.11.0');
  old({ 'sync-tooling': 'bin/sync-tooling.mjs' });
  assert.equal(findingsOf(dir, { io: { ...defaultIo, tracked: () => false } }).predates, null, 'a copy with it');
  writeFileSync(path.join(dir, 'node_modules', '@blinkbitcoin', 'app-tooling', 'package.json'), '{');
  assert.equal(
    findingsOf(dir, { io: { ...defaultIo, tracked: () => false } }).predates,
    null,
    'an unreadable copy is no answer',
  );
  const devOnly = app({
    name: 'app',
    dependencies: { 'react-native': '0.85.3' },
    devDependencies: { '@blinkbitcoin/app-tooling': SPEC('a'.repeat(40)) },
  });
  mkdirSync(path.join(devOnly, 'node_modules', '@blinkbitcoin', 'app-tooling'), { recursive: true });
  writeFileSync(
    path.join(devOnly, 'node_modules', '@blinkbitcoin', 'app-tooling', 'package.json'),
    JSON.stringify({ version: '0.11.0' }),
  );
  run(['--native-stack', 'bare', '--no-install'], devOnly, { answers: GIT });
  assert.equal(read(devOnly).devDependencies['@blinkbitcoin/app-tooling'], SPEC(RELEASE));
});

test('every pnpm process runs with corepack strict mode off, so an app that declares npm still gets pnpm', () => {
  const dir = app({ ...EXPO, packageManager: 'npm@10.9.0' });
  const { exec, envs } = run([], dir, { answers: { 'pnpm --version': '10.0.0' } });
  assert.ok(exec.length >= 2, 'the version probe and the install both ran');
  for (const env of envs) assert.equal(env.COREPACK_ENABLE_STRICT, '0', 'every spawned environment carries it');
  assert.equal(envs[0]?.PATH, process.env.PATH, 'the rest of the environment is kept');
});

// --- the pin the workflows already call ------------------------------------------

const OLD = 'a'.repeat(40);
/** A caller of `workflow` at `ref`, its uses: on line 3. */
const callAt = (workflow: string, ref: string) =>
  `jobs:\n  a:\n    uses: blinkbitcoin/shared-workflows/.github/workflows/${workflow}@${ref}\n`;
const TOOLING = '@blinkbitcoin/app-tooling';

test('without --ref the package follows the full SHA the workflows call, with its release tag, asking git nothing, so one-pin holds', () => {
  const dir = app(NONE, {
    'ci.yml': callAt('check.yml', `${OLD} # v0.29.0`),
    'pr-title.yml': callAt('pr-title.yml', `${OLD} # v0.29.0`),
  });
  const { code, log, exec } = run(['--native-stack', 'bare'], dir);
  assert.equal(code, 0);
  assert.deepEqual(exec, [
    ['pnpm', 'install', '<app>'],
    ['pnpm', 'exec', 'sync-tooling', '--root', dir, '--native-stack', 'bare', '<app>'],
  ]);
  assert.equal(log[0], `added ${TOOLING} at ${OLD} (v0.29.0)`);
  assert.equal(read(dir).devDependencies[TOOLING], SPEC(OLD));
  assert.deepEqual(
    pinProblems({ callers: readCallers(dir), pkg: read(dir), lockfile: null }),
    [],
    "check-contract's one-pin row",
  );
  // A SHA without its # vX.Y.Z is taken as it is, with no release named.
  const untagged = run(['--native-stack', 'bare', '--no-install'], app(NONE, { 'ci.yml': callAt('check.yml', OLD) }));
  assert.equal(untagged.log[0], `added ${TOOLING} at ${OLD}`);
  assert.ok(!untagged.exec.some(([cmd]) => cmd === 'git'));
});

test('a quoted uses: value is the same pin: double or single quotes, the package follows its SHA', () => {
  for (const q of ['"', "'"]) {
    const dir = app(NONE, {
      'ci.yml': `jobs:\n  a:\n    uses: ${q}blinkbitcoin/shared-workflows/.github/workflows/check.yml@${OLD}${q} # v0.29.0\n`,
    });
    const { code, log, exec } = run(['--native-stack', 'bare', '--no-install'], dir);
    assert.equal(code, 0, q);
    assert.equal(log[0], `added ${TOOLING} at ${OLD} (v0.29.0)`, q);
    assert.ok(!exec.some(([cmd]) => cmd === 'git'), q);
    assert.match(
      text(dir, '.github/workflows/ci-code-scanning.yml'),
      new RegExp(`@${OLD} # v0\\.29\\.0$`, 'm'),
      'a new caller follows it',
    );
  }
});

test('workflows that call a tag or branch take the package to its commit, looked up with git; one that is not there is named with its calls', () => {
  const dir = app(NONE, { 'ci.yml': callAt('check.yml', 'main') });
  const { code, log } = run(['--native-stack', 'bare', '--no-install'], dir, { answers: GIT });
  assert.equal(code, 0);
  assert.equal(log[0], `added ${TOOLING} at ${'f'.repeat(40)}`);
  const gone = run([], app(NONE, { 'ci.yml': callAt('check.yml', 'v9') }), { answers: GIT });
  assert.deepEqual(
    [gone.code, gone.error],
    [
      1,
      [
        'sync-tooling: v9 is no tag, branch or commit of blinkbitcoin/shared-workflows, which the workflows call (ci.yml:3 @v9): move them to a tag or commit that is there, or give --ref',
      ],
    ],
  );
});

test('workflows that call two refs stop the run with exit 2, naming each call and the fix, before anything is written or asked', () => {
  const dir = app(NONE, {
    'ci.yml': callAt('check.yml', `${OLD} # v0.29.0`),
    'pr-title.yml': callAt('pr-title.yml', 'v0'),
  });
  const { code, error, exec } = run([], dir, { answers: GIT });
  assert.deepEqual([code, exec], [2, []]);
  assert.deepEqual(error, [
    `sync-tooling: the workflows call shared-workflows at 2 refs, so there is no one commit to pin ${TOOLING} at: ci.yml:3 @${OLD}, pr-title.yml:3 @v0. Move every one of those uses: lines to the same ref (check-contract's one-pin row asks it too), or give --ref`,
  ]);
  assert.equal(read(dir).devDependencies, undefined, 'package.json untouched');
});

test('--ref overrides the workflows, and names each call left at another commit, with or without a release tag', () => {
  const dir = app(NONE, {
    'ci.yml': callAt('check.yml', `${OLD} # v0.29.0`),
    'pr-title.yml': callAt('pr-title.yml', 'v9'),
  });
  const { code, log } = run(['--ref', 'v0', '--native-stack', 'bare', '--no-install'], dir, { answers: GIT });
  assert.equal(code, 0);
  assert.equal(read(dir).devDependencies[TOOLING], SPEC(RELEASE));
  assert.deepEqual(log.slice(0, 2), [
    `note: --ref v0 is ${RELEASE}, but the workflows call another commit (ci.yml:3 @${OLD}, pr-title.yml:3 @v9): move those uses: lines to @${RELEASE} # v0.31.0 too, so the workflows and ${TOOLING} are one commit (check-contract's one-pin row)`,
    `added ${TOOLING} at ${RELEASE} (v0.31.0)`,
  ]);
  const branch = run(
    ['--ref', 'main', '--no-install'],
    app(NONE, { 'ci.yml': callAt('check.yml', `${OLD} # v0.29.0`) }),
    { answers: GIT },
  );
  assert.ok(branch.log[0]?.includes(`move those uses: lines to @${'f'.repeat(40)} too`), branch.log[0]);
  // Workflows on a tag at the same commit, or on that commit, need no move.
  for (const ref of ['v0', `${RELEASE} # v0.31.0`]) {
    const same = run(['--ref', 'v0.31.0', '--no-install'], app(NONE, { 'ci.yml': callAt('check.yml', ref) }), {
      answers: GIT,
    });
    assert.ok(!same.log.some((line) => line.startsWith('note: --ref')), ref);
  }
});

test('--ref re-pins an app that has the package, then installs and hands over; at that commit already, the run says so and goes on', () => {
  const pinned = app({ ...NONE, devDependencies: { [TOOLING]: SPEC(OLD) } });
  const moved = run(['--ref', 'v0', '--native-stack', 'bare'], pinned, { answers: GIT });
  assert.equal(moved.code, 0);
  assert.equal(moved.log[0], `pinned ${TOOLING} at ${RELEASE} (v0.31.0)`);
  assert.equal(read(pinned).devDependencies[TOOLING], SPEC(RELEASE));
  assert.deepEqual(moved.exec.slice(1), [
    ['pnpm', 'install', '<app>'],
    ['pnpm', 'exec', 'sync-tooling', '--root', pinned, '--native-stack', 'bare', '<app>'],
  ]);
  const there = app({ ...NONE, devDependencies: { [TOOLING]: SPEC(RELEASE) } });
  const same = run(['--ref', 'v0', '--native-stack', 'bare', '--no-install'], there, { answers: GIT });
  assert.equal(same.code, 0);
  assert.equal(same.log[0], `${TOOLING} is at ${RELEASE} already, the commit --ref v0 names`);
  assert.ok(same.log.includes('created Makefile'), 'this run goes on');
  // Without --ref an app that has the package is not re-pinned, whatever its workflows call.
  const kept = app({ ...NONE, devDependencies: { [TOOLING]: SPEC(OLD) } }, { 'ci.yml': callAt('check.yml', 'v0') });
  run(['--native-stack', 'bare', '--no-install'], kept, { answers: GIT });
  assert.equal(read(kept).devDependencies[TOOLING], SPEC(OLD));
});

/** node_modules holding a copy of the package from before sync-tooling. */
function oldCopy(dir: string) {
  mkdirSync(path.join(dir, 'node_modules', '@blinkbitcoin', 'app-tooling'), { recursive: true });
  writeFileSync(
    path.join(dir, 'node_modules', '@blinkbitcoin', 'app-tooling', 'package.json'),
    JSON.stringify({ version: '0.11.0', bin: { doctor: 'bin/doctor.mjs' } }),
  );
}

test('a copy from before sync-tooling at the commit the workflows call stops the run naming the calls to move, not a re-pin that one-pin undoes', () => {
  const dir = app(
    { ...NONE, devDependencies: { [TOOLING]: SPEC(OLD) } },
    { 'ci.yml': callAt('check.yml', `${OLD} # v0.29.0`) },
  );
  oldCopy(dir);
  const { code, error, exec } = run(['--native-stack', 'bare'], dir);
  assert.equal(code, 1);
  assert.equal(read(dir).devDependencies[TOOLING], SPEC(OLD), "left at the workflows' commit");
  assert.deepEqual(exec, [['pnpm', 'install', '<app>']]);
  assert.deepEqual(error, [
    `sync-tooling: the installed ${TOOLING} 0.11.0 predates sync-tooling, so pnpm exec finds no sync-tooling; ${TOOLING} is pinned at ${OLD}, the commit the workflows call (ci.yml:3 @${OLD}): move those uses: lines to a shared-workflows release that has sync-tooling (v0.31.0 or later), then run sync-tooling again`,
  ]);
});

// --- --from: a local clone instead of GitHub --------------------------------------

/** A shared-workflows clone holding the package under `name`, or with no package.json when `name` is null. */
function clone(name: string | true | null = '@blinkbitcoin/app-tooling') {
  const dir = path.join(scratch, `clone-${count++}`);
  mkdirSync(path.join(dir, 'packages', 'app-tooling'), { recursive: true });
  if (name !== null)
    writeFileSync(
      path.join(dir, 'packages', 'app-tooling', 'package.json'),
      typeof name === 'string' ? JSON.stringify({ name }) : '{',
    );
  return dir;
}
const LINK = (dir: string) => `link:${dir}/packages/app-tooling`;

/** parseArgs, with every field of either answer readable. */
const parsed = (argv: string[], cwd: string): Partial<Omit<Args, 'error'>> & { error?: string } => parseArgs(argv, cwd);

test('--from takes a path, resolved against the working directory, and refuses --ref beside it', () => {
  assert.deepEqual(parseArgs(['--from', '../clone'], '/work/app'), {
    root: '/work/app',
    nativeStack: '',
    ref: null,
    from: '/work/clone',
    checkOnly: false,
    install: true,
  });
  assert.equal(parsed([], '/work/app').from, null);
  assert.match(
    parsed(['--from', '/x', '--ref', 'v0'], '/').error as string,
    /^--from takes the package from a local clone and --ref from GitHub: give one of them$/,
  );
  assert.match(parsed(['--ref', 'v0', '--from', '/x'], '/').error as string, /give one of them/);
  assert.match(parsed(['--from'], '/').error as string, /^--from takes a value/);
});

test('--from with --ref, a directory with no package, or one that names another package is a bad argument, exit 2, and nothing is written', () => {
  const dir = app(NONE);
  const both = run(['--from', clone(), '--ref', 'v0'], dir);
  assert.deepEqual([both.code, both.exec], [2, []]);
  const missing = run(['--from', clone(null)], dir);
  assert.equal(missing.code, 2);
  assert.match(
    missing.error[0] as string,
    /^sync-tooling: --from .*clone-\d+: no .*packages\/app-tooling\/package\.json: give the root of a shared-workflows clone or worktree$/,
  );
  const other = run(['--from', clone('left-pad')], dir);
  assert.equal(other.code, 2);
  assert.match(other.error[0] as string, /package\.json is not @blinkbitcoin\/app-tooling \(it names left-pad\)/);
  const unreadable = run(['--from', clone(true)], dir);
  assert.equal(unreadable.code, 2);
  assert.match(unreadable.error[0] as string, /it names nothing readable/);
  assert.equal(read(dir).devDependencies, undefined, 'package.json untouched');
});

test('--from links the package to the clone as an absolute path, asks git and GitHub nothing, and installs and hands over like a pin', () => {
  const from = clone();
  const dir = app(NONE);
  const { code, log, exec } = run(['--native-stack', 'bare', '--from', from], dir);
  assert.equal(code, 0);
  assert.deepEqual(exec, [
    ['pnpm', 'install', '<app>'],
    ['pnpm', 'exec', 'sync-tooling', '--root', dir, '--native-stack', 'bare', '--from', from, '<app>'],
  ]);
  // The hand-off carries --from: the linked copy would otherwise take a link for a pin to replace.
  assert.equal(read(dir).devDependencies['@blinkbitcoin/app-tooling'], LINK(from));
  assert.ok(log[0]?.startsWith(`added @blinkbitcoin/app-tooling as ${LINK(from)}, no request to GitHub`), log[0]);
});

test('a second run with --from is idempotent: the link stays, nothing is bootstrapped, and the next steps say to unlink before merging', () => {
  const from = clone();
  const dir = app({ ...NONE, devDependencies: { '@blinkbitcoin/app-tooling': LINK(from) } });
  const first = run(['--native-stack', 'bare', '--no-install', '--from', from], dir);
  assert.equal(first.code, 0);
  assert.ok(!first.log.some((line) => line.includes('no request to GitHub')), 'not re-linked');
  assert.equal(read(dir).devDependencies['@blinkbitcoin/app-tooling'], LINK(from));
  assert.ok(stepped(first.log, `is linked to ${from}/packages/app-tooling`), first.log.join('\n'));
  assert.ok(stepped(first.log, 'run sync-tooling without --from'));
  const again = run(['--native-stack', 'bare', '--no-install', '--from', from], dir);
  assert.equal(read(dir).devDependencies['@blinkbitcoin/app-tooling'], LINK(from));
  assert.ok(!again.exec.some(([cmd]) => cmd === 'git'));
});

test('--from moves an app pinned to a commit, or linked to another clone, onto this link', () => {
  const from = clone();
  const pinned = app({ ...NONE, dependencies: { ...NONE.dependencies, '@blinkbitcoin/app-tooling': SPEC(RELEASE) } });
  const first = run(['--native-stack', 'bare', '--no-install', '--from', from], pinned);
  assert.equal(read(pinned).dependencies['@blinkbitcoin/app-tooling'], LINK(from), 'in the field it was');
  assert.ok(first.log[0]?.startsWith(`linked @blinkbitcoin/app-tooling as ${LINK(from)}`), first.log[0]);
  const elsewhere = app({ ...NONE, devDependencies: { '@blinkbitcoin/app-tooling': LINK('/other/clone') } });
  run(['--native-stack', 'bare', '--no-install', '--from', from], elsewhere);
  assert.equal(read(elsewhere).devDependencies['@blinkbitcoin/app-tooling'], LINK(from));
});

test('a run without --from replaces a link with the GitHub pin and says so', () => {
  const dir = app({ ...NONE, devDependencies: { '@blinkbitcoin/app-tooling': LINK('/some/clone') } });
  const { code, log } = run(['--native-stack', 'bare', '--no-install'], dir, { answers: GIT });
  assert.equal(code, 0);
  assert.equal(read(dir).devDependencies['@blinkbitcoin/app-tooling'], SPEC(RELEASE));
  assert.equal(
    log[0],
    `pinned @blinkbitcoin/app-tooling at ${RELEASE} (v0.31.0), replacing its link (${LINK('/some/clone')})`,
  );
  assert.ok(!stepped(log, 'is linked to'), 'no link left to warn about');
});

test('--from a clone whose copy predates sync-tooling stops naming the clone and the fix', () => {
  const from = clone();
  const dir = app(NONE);
  oldCopy(dir);
  const { code, error } = run(['--native-stack', 'bare', '--from', from], dir);
  assert.deepEqual(
    [code, error],
    [
      1,
      [
        `sync-tooling: the clone at ${from} holds ${TOOLING} 0.11.0, which predates sync-tooling, so pnpm exec finds no sync-tooling: check out a shared-workflows commit that has it there, then run sync-tooling again`,
      ],
    ],
  );
});

test('doctor findings carry the links, and a copy with none says so', () => {
  const io = { ...defaultIo, tracked: () => false };
  const linked = app({ ...NONE, devDependencies: { '@blinkbitcoin/app-tooling': LINK('/some/clone') } });
  assert.deepEqual(findingsOf(linked, { io }).linked, [
    { name: '@blinkbitcoin/app-tooling', field: 'devDependencies', spec: LINK('/some/clone') },
  ]);
  assert.deepEqual(findingsOf(app(BARE), { io }).linked, []);
  assert.deepEqual(findingsOf(app('{'), { io }).linked, []);
});

test('sync-tooling creates .editorconfig, .gitattributes, and .git-blame-ignore-revs when missing, and never overwrites an existing .editorconfig', () => {
  const fresh = app(BARE);
  assert.equal(run([], fresh).code, 0);
  assert.match(text(fresh, '.editorconfig'), /root = true/);
  assert.match(text(fresh, '.gitattributes'), /\*\.pbxproj -text/);
  assert.match(text(fresh, '.git-blame-ignore-revs'), /git blame/);

  const custom = app(BARE);
  const appOwned = 'root = true\n\n[*]\nindent_size = 4\n';
  writeFileSync(path.join(custom, '.editorconfig'), appOwned);
  assert.equal(run([], custom).code, 0);
  assert.equal(text(custom, '.editorconfig'), appOwned, 'existing app-owned .editorconfig stays untouched');
});
