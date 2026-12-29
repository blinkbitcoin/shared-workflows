import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import {
  applies,
  applyDevDependencies,
  describeDevDependencyDrift,
  devDependencyDrift,
  readDevDependencies,
  wantedDevDependencies,
  wantedExpoPackages,
} from '../../src/lib/sync-dependencies.mts';
import { SHARED_SCRIPTS } from '../../src/lib/sync-scripts.mts';

const scratch = mkdtempSync(path.join(tmpdir(), 'sync-dependencies-'));
after(() => rmSync(scratch, { recursive: true, force: true }));

const devDependencies = readDevDependencies();
const contract = JSON.parse(readFileSync(new URL('../../contract.json', import.meta.url), 'utf8'));
const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
const profiles = (...names: string[]) => new Set(names);

/** A contract row, as far as these cases read it. */
interface Row {
  id: string;
  kind: string;
  target: string;
  profile: string;
  stack?: string;
}

// --- the devDependencies itself -------------------------------------------------------

test('TypeScript 7.1 or later is pinned as @typescript/native for every app, and check:types runs it, beside the SDK-chosen typescript', () => {
  const match = /^npm:typescript@(\d+)\.(\d+)\.\d+(?:-[\w.]+)?$/.exec(
    devDependencies.pins['@typescript/native'] as string,
  );
  assert.ok(match, devDependencies.pins['@typescript/native']);
  const [major, minor] = [Number(match[1]), Number(match[2])];
  assert.ok(major > 7 || (major === 7 && minor >= 1), `TypeScript ${major}.${minor} is below the 7.1 minimum`);
  assert.deepEqual(devDependencies.when['@typescript/native'], {});
  assert.equal(SHARED_SCRIPTS['check:types'], 'node node_modules/@typescript/native/bin/tsc --noEmit');
  assert.ok(
    'typescript' in devDependencies.expoInstall,
    "typescript (6, for the tools that import its API) is still the Expo SDK's choice",
  );
});

test('every pin is an exact version, with a condition, and every condition names a pin', () => {
  // An exact version, or an npm alias of one (`npm:typescript@7.1.0-beta`), prerelease included.
  for (const [name, version] of Object.entries(devDependencies.pins))
    assert.match(version, /^(?:npm:(?:@[\w.-]+\/)?[\w.-]+@)?\d+\.\d+\.\d+(?:-[\w.]+)?$/, name);
  assert.deepEqual(Object.keys(devDependencies.when).toSorted(), Object.keys(devDependencies.pins).toSorted());
  for (const name of Object.keys(devDependencies.expoInstall))
    assert.ok(!(name in devDependencies.pins), `${name} is SDK-tied and also pinned`);
  const known = new Set(Object.keys(contract.profiles));
  for (const condition of [...Object.values(devDependencies.when), ...Object.values(devDependencies.expoInstall)]) {
    assert.ok(!condition.stack || ['expo', 'bare'].includes(condition.stack), JSON.stringify(condition));
    assert.ok(!condition.profile || known.has(condition.profile), JSON.stringify(condition));
  }
});

test('every package the contract requires is pinned or added with expo install, under the same profile and stack', () => {
  for (const row of contract.requirements.filter((r: Row) => r.kind === 'package-dep')) {
    const condition = devDependencies.when[row.target] ?? devDependencies.expoInstall[row.target];
    assert.ok(condition, `${row.target} (${row.id}) is in neither list`);
    assert.equal(condition.profile ?? 'checks', row.profile, row.id);
    if (row.stack) assert.ok(condition.stack === row.stack || row.target in devDependencies.expoInstall, row.id);
  }
});

test("every package a preset names as a peer dependency, and the devDependencies pins, is pinned within the preset's range floor", () => {
  for (const [name, range] of Object.entries(pkg.peerDependencies as Record<string, string>)) {
    if (!(name in devDependencies.pins)) continue;
    const floor = range.replace(/^>=/, '').split('.').map(Number);
    const pin = (devDependencies.pins[name] as string).split('.').map(Number);
    const below = floor.findIndex((part: number, index: number) => pin[index] !== part);
    assert.ok(
      below === -1 || (pin[below] as number) > (floor[below] as number),
      `${name} ${devDependencies.pins[name]} is below the peer floor ${range}`,
    );
  }
});

test('lefthook is the version versions.json pins, which check-tool-versions holds a machine to', () => {
  const versions = JSON.parse(readFileSync(new URL('../../versions.json', import.meta.url), 'utf8'));
  assert.equal(
    devDependencies.pins.lefthook,
    versions.tools.lefthook.version,
    'a bump of one moves the other in the same pull request',
  );
});

test('readDevDependencies reads another devDependencies when given one', () => {
  const file = path.join(scratch, 'devDependencies.json');
  writeFileSync(
    file,
    JSON.stringify({
      devDependencies: { a: '1.0.0' },
      appTooling: { when: { a: {} }, expoInstall: {}, allowBuilds: { b: 'why' } },
    }),
  );
  assert.deepEqual(readDevDependencies(file), {
    pins: { a: '1.0.0' },
    when: { a: {} },
    expoInstall: {},
    allowBuilds: ['b'],
  });
});

// --- which packages an app takes ---------------------------------------------

test('a condition holds on the stack it names and the profile it names, checks when it names none', () => {
  const expo = { stack: 'expo', profiles: profiles('checks', 'unit') };
  assert.equal(applies({}, expo), true);
  assert.equal(applies({ stack: 'expo' }, expo), true);
  assert.equal(applies({ stack: 'bare' }, expo), false);
  assert.equal(applies({ profile: 'unit' }, expo), true);
  assert.equal(applies({ profile: 'web' }, expo), false);
  assert.equal(applies({}, { stack: 'bare', profiles: profiles('unit') }), false, 'checks is not run');
});

test('an Expo app takes the Expo packages, a bare one the shared ones only, and web takes Playwright', () => {
  const names = (app: Parameters<typeof applies>[1]) => wantedDevDependencies(devDependencies, app).map((p) => p.name);
  const bare = names({ stack: 'bare', profiles: profiles('checks', 'unit') });
  assert.deepEqual(bare, [
    '@biomejs/biome',
    '@commitlint/cli',
    '@commitlint/config-conventional',
    '@typescript/native',
    'knip',
    'lefthook',
    'oxlint',
  ]);
  const expo = names({ stack: 'expo', profiles: profiles('checks', 'unit') });
  for (const name of ['eslint-plugin-expo', 'expo-doctor', 'jest', '@testing-library/react-native', ...bare])
    assert.ok(expo.includes(name), name);
  assert.ok(!expo.includes('@playwright/test'));
  assert.ok(names({ stack: 'bare', profiles: profiles('checks', 'web') }).includes('@playwright/test'));
  assert.deepEqual(wantedDevDependencies(devDependencies, { stack: 'bare', profiles: profiles('checks') })[0], {
    name: '@biomejs/biome',
    version: devDependencies.pins['@biomejs/biome'],
  });
});

test('only an Expo app takes the SDK-tied packages, and @expo/fingerprint only when it releases', () => {
  assert.deepEqual(
    wantedExpoPackages(devDependencies, { stack: 'bare', profiles: profiles('checks', 'unit', 'release') }),
    [],
  );
  assert.deepEqual(wantedExpoPackages(devDependencies, { stack: 'expo', profiles: profiles('checks', 'unit') }), [
    '@types/react',
    'expo-build-properties',
    'jest-expo',
    'typescript',
  ]);
  assert.ok(
    wantedExpoPackages(devDependencies, { stack: 'expo', profiles: profiles('checks', 'release') }).includes(
      '@expo/fingerprint',
    ),
  );
});

// --- drift and its fix --------------------------------------------------------

const want = [
  { name: 'a', version: '1.0.0' },
  { name: 'b', version: '2.0.0' },
  { name: 'c', version: '3.0.0' },
];

test('devDependencyDrift names a package at another version, written any other way, or missing, and where it is', () => {
  const drift = devDependencyDrift(
    { devDependencies: { a: '1.0.0', b: '^2.0.0' }, dependencies: { c: '2.9.0' } },
    want,
  );
  assert.deepEqual(drift, [
    { name: 'b', have: '^2.0.0', want: '2.0.0', field: 'devDependencies' },
    { name: 'c', have: '2.9.0', want: '3.0.0', field: 'dependencies' },
  ]);
  assert.deepEqual(devDependencyDrift({}, want.slice(0, 1)), [
    { name: 'a', have: null, want: '1.0.0', field: 'devDependencies' },
  ]);
  assert.deepEqual(devDependencyDrift({ devDependencies: { a: '1.0.0' } }, want.slice(0, 1)), []);
});

test('applyDevDependencies sets each version where it was found, sorts a field that gained a package, and leaves the input alone', () => {
  const before = { name: 'app', devDependencies: { z: '1.0.0', b: '^2.0.0' }, dependencies: { c: '2.9.0' } };
  const copy = structuredClone(before);
  const updated = applyDevDependencies(before, devDependencyDrift(before, want));
  assert.deepEqual(before, copy, 'the input is not changed');
  assert.deepEqual(Object.entries(updated.devDependencies as Record<string, string>), [
    ['a', '1.0.0'],
    ['b', '2.0.0'],
    ['z', '1.0.0'],
  ]);
  assert.deepEqual(updated.dependencies, { c: '3.0.0' });
  // Only versions changed: the order the app wrote stays.
  const unsorted = { devDependencies: { z: '0.1.0', b: '1.0.0' } };
  assert.deepEqual(
    Object.keys(
      applyDevDependencies(unsorted, devDependencyDrift(unsorted, [{ name: 'b', version: '2.0.0' }]))
        .devDependencies as Record<string, string>,
    ),
    ['z', 'b'],
  );
  assert.deepEqual(
    applyDevDependencies({ name: 'x' }, [{ name: 'a', have: null, want: '1.0.0', field: 'devDependencies' }]),
    { name: 'x', devDependencies: { a: '1.0.0' } },
  );
});

test('describeDevDependencyDrift says what the app has and what is shared', () => {
  assert.equal(
    describeDevDependencyDrift({ name: 'a', have: null, want: '1.0.0' }),
    'a is missing; the shared version is 1.0.0',
  );
  assert.equal(
    describeDevDependencyDrift({ name: 'a', have: '^0.9.0', want: '1.0.0' }),
    'a is ^0.9.0; the shared version is 1.0.0',
  );
});
