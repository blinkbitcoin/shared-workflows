// lib/runtime-prereleases.mts: the prereleases an app ships and the
// exceptions that allow them. Covered: the specs that name a prerelease (exact,
// a v prefix, each range form, an upper bound, an alias) and the ones that do
// not (stable, a <X.Y.Z-0 bound, another source), name patterns, an until day, which rule names a
// prerelease, and the list over a package.json's runtime fields.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  allows,
  lapsed,
  nameMatches,
  type Prerelease,
  prereleaseIn,
  prereleaseRule,
  RUNTIME_FIELDS,
  runtimePrereleases,
} from '../../src/lib/runtime-prereleases.mts';

const NOW = Date.parse('2026-12-01T12:00:00Z');

test('a spec names a prerelease exact, with a v, as any range bound, or through an alias', () => {
  assert.deepEqual(prereleaseIn('2.0.0-beta.3'), { version: '2.0.0-beta.3', range: '2.0.0-beta.3' });
  assert.deepEqual(prereleaseIn('v2.0.0-rc.1'), { version: '2.0.0-rc.1', range: 'v2.0.0-rc.1' });
  assert.deepEqual(prereleaseIn('^2.0.0-beta5'), { version: '2.0.0-beta5', range: '^2.0.0-beta5' });
  assert.equal(prereleaseIn('~3.0.0-rc.1')?.version, '3.0.0-rc.1');
  assert.equal(prereleaseIn('>=2.0.0-beta.1 <3.0.0-0')?.version, '2.0.0-beta.1');
  assert.equal(prereleaseIn('<=2.0.0-rc.1 || >2.0.0-rc.2')?.version, '2.0.0-rc.1');
  assert.equal(prereleaseIn('<2.0.0-0 || >2.0.0-rc.2')?.version, '2.0.0-rc.2');
  assert.equal(prereleaseIn('^1.2.0 || 2.0.0-next.4')?.version, '2.0.0-next.4');
  assert.equal(prereleaseIn('1.0.0 - 2.0.0-beta')?.version, '2.0.0-beta');
  assert.equal(prereleaseIn('=1.0.0-pre.53')?.version, '1.0.0-pre.53');
  assert.deepEqual(prereleaseIn('npm:typescript@^7.1.0-beta'), { version: '7.1.0-beta', range: '^7.1.0-beta' });
  assert.equal(prereleaseIn('npm:@scope/pkg@1.0.0-dev.1')?.version, '1.0.0-dev.1');
});

test('an upper bound admits its own prereleases, except <X.Y.Z-0, below which nothing sorts', () => {
  // node-semver: satisfies('2.0.0-beta.1', '>=1.2.0 <2.0.0-rc.1') is true.
  assert.equal(prereleaseIn('>=1.2.0 <2.0.0-rc.1')?.version, '2.0.0-rc.1');
  assert.equal(prereleaseIn('<2.0.0-rc.1')?.version, '2.0.0-rc.1');
  assert.equal(prereleaseIn('<=2.0.0-rc.1')?.version, '2.0.0-rc.1');
  assert.equal(prereleaseIn('<=2.0.0-0')?.version, '2.0.0-0');
  assert.equal(prereleaseIn('<2.0.0-0.0')?.version, '2.0.0-0.0');
  assert.equal(prereleaseIn('<2.0.0-a-0')?.version, '2.0.0-a-0');
});

test('a stable spec, or one from anywhere but the registry, names none', () => {
  for (const spec of [
    '1.2.3',
    '^1.2.3',
    '1.0.0 - 2.0.0',
    '1.2.3+build.5',
    '>=1.2.0 <2.0.0-0',
    '<2.0.0-0',
    '< 2.0.0-0',
    '<v2.0.0-0',
    '^1.0.0 || <3.0.0-0',
    'latest',
    '*',
    'npm:typescript@6.0.3',
  ]) {
    assert.equal(prereleaseIn(spec), null, spec);
  }
  for (const spec of [
    'workspace:2.0.0-beta.1',
    'github:owner/repository#v2.0.0-beta',
    'https://example.com/pkg-2.0.0-beta.tgz',
    'file:../pkg-1.0.0-rc',
    '../vendor/pkg-1.0.0-rc',
  ]) {
    assert.equal(prereleaseIn(spec), null, spec);
  }
});

test('a rule name matches whole names, a * any run of characters, nothing else special', () => {
  assert.equal(nameMatches('wallet', 'wallet'), true);
  assert.equal(nameMatches('wallet', 'wallet-sdk'), false);
  assert.equal(nameMatches('expo-*', 'expo-router'), true);
  assert.equal(nameMatches('@expo/*', '@expo/vector-icons'), true);
  assert.equal(nameMatches('a.b', 'axb'), false);
});

test('a rule holds through its until day and lapses after it; no until never lapses', () => {
  assert.equal(lapsed({ until: '2026-12-01' }, NOW), false);
  assert.equal(lapsed({ until: '2026-11-30' }, NOW), true);
  assert.equal(lapsed({}, NOW), false);
  assert.equal(allows(undefined, NOW), false);
  assert.equal(allows({ until: '2026-11-30' }, NOW), false);
  assert.equal(allows({ name: 'x' }, NOW), true);
});

test('a rule names a prerelease by name or alias target, and by version or range when it has one', () => {
  const pre = prereleaseIn('^2.0.0-beta5') as Prerelease;
  const rule = (extra?: { version: string }) => ({ name: 'screenguard', reason: 'r', ...extra });
  assert.equal(prereleaseRule('screenguard', '^2.0.0-beta5', pre, [rule()])?.name, 'screenguard');
  assert.ok(prereleaseRule('screenguard', '^2.0.0-beta5', pre, [rule({ version: '2.0.0-beta5' })]));
  assert.ok(prereleaseRule('screenguard', '^2.0.0-beta5', pre, [rule({ version: '^2.0.0-beta5' })]));
  assert.equal(prereleaseRule('screenguard', '^2.0.0-beta5', pre, [rule({ version: '2.0.0-beta6' })]), undefined);
  assert.equal(prereleaseRule('other', '^2.0.0-beta5', pre, [rule()]), undefined);
  const aliased = prereleaseIn('npm:typescript@7.1.0-beta') as Prerelease;
  assert.ok(
    prereleaseRule('@typescript/native', 'npm:typescript@7.1.0-beta', aliased, [{ name: 'typescript', reason: 'r' }]),
  );
});

test('every runtime prerelease is listed, in field order, with its rule and whether it is allowed', () => {
  assert.deepEqual(RUNTIME_FIELDS, ['dependencies', 'optionalDependencies']);
  const manifest = {
    dependencies: { react: '19.2.0', screenguard: '^2.0.0-beta5', odd: 7 },
    optionalDependencies: { maps: '3.0.0-rc.1' },
    devDependencies: { typescript: '7.1.0-beta' },
  };
  const rules = [
    { name: 'screenguard', reason: 'the 2.0 screen protection' },
    { name: 'maps', reason: 'was waiting', until: '2026-11-30' },
  ];
  assert.deepEqual(runtimePrereleases(manifest, rules, NOW), [
    {
      field: 'dependencies',
      name: 'screenguard',
      spec: '^2.0.0-beta5',
      version: '2.0.0-beta5',
      range: '^2.0.0-beta5',
      rule: rules[0],
      allowed: true,
    },
    {
      field: 'optionalDependencies',
      name: 'maps',
      spec: '3.0.0-rc.1',
      version: '3.0.0-rc.1',
      range: '3.0.0-rc.1',
      rule: rules[1],
      allowed: false,
    },
  ]);
  assert.deepEqual(runtimePrereleases({}, [], NOW), []);
  assert.deepEqual(runtimePrereleases(null, [], NOW), []);
});
