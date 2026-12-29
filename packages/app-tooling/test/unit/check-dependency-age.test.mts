// bin/check-dependency-age.mts: a pin older than its limit while a newer
// release exists. Covered: version precedence and the prerelease rule, the
// verdict (stale, still the newest, young, exactly at the limit, a newer
// release inside its cooldown), a runtime prerelease no exception names,
// package.json classification (runtime at 30 days, dev at 90, --dev,
// --dev-only, the limit flags), npm aliases and skipped specs, exception rules from app-tooling.json (by name, pattern, alias and version, until their day, and the ones that do nothing), versions.json
// tools against GitHub releases (major-only skipped, a pin read by its own tag,
// the token), its mise entries with a version and shell entries with a release,
// a line pin (as old as its first release, a newer line newer) and tags written
// with underscores, every usage, registry and network error, --help, and one run as
// a program. Every fetch is a fake: no test reaches the network.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  assess,
  compareVersions,
  countsAsNewer,
  type Fetch,
  label,
  main,
  nameMatches,
  parseLine,
  parsePin,
  parseVersion,
  type RegistryPin,
  type ReleaseSource,
  toolPins,
  type Version,
  type VersionsTable,
} from '../../src/bin/check-dependency-age.mts';

const BIN = fileURLToPath(new URL('../../src/bin/check-dependency-age.mts', import.meta.url));
const NOW = Date.parse('2026-12-01T00:00:00Z');
const REGISTRY = 'https://registry.npmjs.org';
const GITHUB = 'https://api.github.com/repos';
const daysAgo = (days: number) => new Date(NOW - days * 86_400_000).toISOString();
const v = (text: string) => parseVersion(text) as Version;

const dirs: string[] = [];
after(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

/** A directory holding the given files, each an object written as JSON or a string as is. */
function tree(files: Record<string, unknown>) {
  const root = mkdtempSync(path.join(tmpdir(), 'check-dependency-age-'));
  dirs.push(root);
  for (const [name, content] of Object.entries(files)) {
    writeFileSync(path.join(root, name), typeof content === 'string' ? content : JSON.stringify(content));
  }
  return root;
}

const NOT_JSON = Symbol('not JSON');

/**
 * A fetch answering from `routes` (URL to body): a missing URL is a 404, an
 * Error is thrown as a network failure, NOT_JSON answers a body that does not parse.
 */
function fakeFetch(routes: Record<string, unknown>) {
  const calls: { url: string; init: { headers: Record<string, string> } }[] = [];
  const fetch = async (url: string, init: { headers: Record<string, string> }) => {
    calls.push({ url, init });
    const body = routes[url];
    if (body === undefined) return { ok: false, status: 404 };
    if (body instanceof Error) throw body;
    return {
      ok: true,
      status: 200,
      json: async () => {
        if (body === NOT_JSON) throw new SyntaxError('Unexpected token <');
        return body;
      },
    };
  };
  // A 404 answers without a body to read.
  return { fetch: fetch as Fetch, calls };
}

/** An npm registry document: version to days ago, with `deprecated` for the ones named. */
function npmDocument(versions: Record<string, number>, deprecated: string[] = []) {
  return {
    time: {
      created: daysAgo(1000),
      modified: daysAgo(1),
      ...Object.fromEntries(Object.entries(versions).map(([version, age]) => [version, daysAgo(age)])),
    },
    versions: Object.fromEntries(
      Object.keys(versions).map((version) => [
        version,
        deprecated.includes(version) ? { deprecated: 'do not use' } : {},
      ]),
    ),
  };
}

async function run(
  argv: string[],
  {
    cwd = '/',
    routes = {},
    env = {},
  }: { cwd?: string; routes?: Record<string, unknown>; env?: NodeJS.ProcessEnv } = {},
) {
  const out: string[] = [];
  const err: string[] = [];
  const { fetch, calls } = fakeFetch(routes);
  const code = await main(argv, {
    cwd,
    env,
    fetch,
    now: NOW,
    stdout: { write: (text) => out.push(text) },
    stderr: { write: (text) => err.push(text) },
  });
  return { code, stdout: out.join(''), stderr: err.join(''), calls };
}

test('versions parse with a leading v and build metadata, and anything else is null', () => {
  assert.deepEqual(v('v1.2.3+build.5'), { text: 'v1.2.3+build.5', core: [1, 2, 3], pre: [] });
  assert.deepEqual(v('7.1.0-beta.2').pre, ['beta', '2']);
  assert.equal(v('^1.2.3'), null);
  assert.equal(v('latest'), null);
});

test('precedence follows semantic versioning, prerelease identifiers included', () => {
  const ordered = [
    '1.0.0-alpha',
    '1.0.0-alpha.1',
    '1.0.0-alpha.beta',
    '1.0.0-beta',
    '1.0.0-beta.2',
    '1.0.0-beta.11',
    '1.0.0-rc.1',
    '1.0.0',
    '1.0.1',
    '1.1.0',
    '2.0.0',
  ];
  for (let i = 1; i < ordered.length; i++) {
    assert.ok(
      compareVersions(v(ordered[i - 1] as string), v(ordered[i] as string)) < 0,
      `${ordered[i - 1]} < ${ordered[i]}`,
    );
    assert.ok(
      compareVersions(v(ordered[i] as string), v(ordered[i - 1] as string)) > 0,
      `${ordered[i]} > ${ordered[i - 1]}`,
    );
  }
  assert.equal(compareVersions(v('1.0.0-beta.2'), v('v1.0.0-beta.2')), 0);
  assert.equal(compareVersions(v('1.0.0'), v('1.0.0')), 0);
});

test('against a stable pin, only a higher stable release counts', () => {
  assert.equal(countsAsNewer(v('1.3.0'), false, v('1.2.0')), true);
  assert.equal(countsAsNewer(v('1.1.0'), false, v('1.2.0')), false);
  assert.equal(countsAsNewer(v('1.2.0'), false, v('1.2.0')), false);
  assert.equal(countsAsNewer(v('2.0.0-beta'), true, v('1.2.0')), false);
  assert.equal(countsAsNewer(v('2.0.0'), true, v('1.2.0')), false, 'a GitHub release marked prerelease');
});

test('against a prerelease pin, a higher stable, the same channel or a later stage counts, a nightly does not', () => {
  const pin = v('7.1.0-beta');
  assert.equal(countsAsNewer(v('7.1.0'), false, pin), true);
  assert.equal(countsAsNewer(v('7.1.0-beta.2'), true, pin), true);
  assert.equal(countsAsNewer(v('7.2.0-beta'), true, pin), true);
  assert.equal(countsAsNewer(v('7.1.0-rc'), true, pin), true);
  assert.equal(countsAsNewer(v('7.1.0-dev.20261130'), true, pin), false);
  assert.equal(countsAsNewer(v('7.2.0-alpha'), true, pin), false);
  assert.equal(countsAsNewer(v('7.0.0'), false, pin), false);
  assert.equal(countsAsNewer(v('7.2.0'), true, pin), false, 'marked prerelease without a channel');
  assert.equal(countsAsNewer(v('7.1.0-dev.2'), true, v('7.1.0-dev.1')), true, 'a nightly against a nightly');
  assert.equal(countsAsNewer(v('7.1.0-rc'), true, v('7.1.0-dev.1')), false, 'a stage against a nightly');
});

test('a pin is stale only when it is past its limit and a newer release is out of its cooldown', () => {
  const pinned = v('1.0.0');
  const release = (text: string, age: number) => ({
    version: v(text),
    date: new Date(daysAgo(age)),
    prerelease: false,
  });
  const base = {
    pinned,
    pinnedDate: new Date(daysAgo(100)),
    now: NOW,
    limitDays: 90,
    cooldownDays: 7,
    patchCooldownDays: 1,
  };
  const stale = assess({
    ...base,
    releases: [
      release('1.0.0', 100),
      release('1.3.0', 3),
      release('1.2.0', 20),
      release('1.1.0', 50),
      release('2.0.0', 7),
    ],
  });
  assert.equal(stale.age, 100);
  assert.equal(stale.stale, true);
  assert.equal(
    stale.newest?.version.text,
    '2.0.0',
    'the highest out of its cooldown, a new major included, not the one inside it',
  );
  assert.equal(assess({ ...base, releases: [release('1.0.0', 100)] }).stale, false, 'still the newest');
  assert.equal(
    assess({ ...base, releases: [release('1.3.0', 3)] }).stale,
    false,
    'the newer minor is inside the cooldown',
  );
  assert.equal(
    assess({ ...base, releases: [release('2.0.0', 3)] }).stale,
    false,
    'the newer major is inside the cooldown',
  );
  assert.equal(
    assess({ ...base, releases: [release('1.0.1', 0)] }).stale,
    false,
    'a patch out today is inside its 1-day cooldown',
  );
  const patched = assess({ ...base, releases: [release('1.0.1', 1)] });
  assert.equal(patched.stale, true, 'a patch counts once it is a day old, not after 7');
  assert.equal(patched.newest?.version.text, '1.0.1');
  const preview = { version: v('1.0.1-rc.1'), date: new Date(daysAgo(1)), prerelease: true };
  assert.equal(
    assess({ ...base, pinned: v('1.0.1-beta'), releases: [preview] }).stale,
    false,
    'a prerelease of the same minor keeps its cooldown',
  );
  assert.equal(
    assess({ ...base, pinnedDate: new Date(daysAgo(30)), releases: [release('1.2.0', 20)] }).stale,
    false,
    'young',
  );
  assert.equal(
    assess({ ...base, pinnedDate: new Date(daysAgo(90)), releases: [release('1.2.0', 20)] }).stale,
    false,
    'exactly at the limit',
  );
});

test('a dependency resolves through an npm: alias, and a spec that is not an exact version is skipped', () => {
  assert.deepEqual(parsePin('jest', '30.5.2'), { name: 'jest', registryName: 'jest', version: v('30.5.2') });
  assert.equal(parsePin('jest', '=30.5.2').version?.text, '30.5.2');
  assert.equal(parsePin('@typescript/native', 'npm:typescript@7.1.0-beta').registryName, 'typescript');
  assert.equal(parsePin('old', 'npm:@scope/real@1.0.0').registryName, '@scope/real');
  assert.equal(parsePin('jest', '^30.0.0').skip, '^30.0.0 is not an exact version, so it has no age');
  assert.equal(parsePin('local', 'workspace:*').skip, 'workspace:* is not an exact version, so it has no age');
});

/** `label` of as much of a pin as it reads. */
const labelOf = (pin: Partial<Parameters<typeof label>[0]>) => label(pin as Parameters<typeof label>[0]);

test('a label names an alias with its package, and a tool or flake input with its repository or its file', () => {
  assert.equal(labelOf({ source: 'npm', name: 'jest', registryName: 'jest' }), 'jest');
  assert.equal(labelOf({ source: 'npm', name: 'tsgo', registryName: 'typescript' }), 'tsgo (npm:typescript)');
  assert.equal(labelOf({ source: 'github', name: 'yq', repository: 'mikefarah/yq' }), 'yq (mikefarah/yq)');
  assert.equal(labelOf({ source: 'github', name: 'node', file: '/x/versions.json' }), 'node (versions.json)');
  assert.equal(labelOf({ source: 'flake', name: 'local', file: '/x/flake.lock' }), 'local (flake.lock)');
});

const APP = {
  dependencies: { react: '19.0.0', 'left-pad': '1.0.0' },
  optionalDependencies: { fsevents: '2.3.3' },
  devDependencies: { jest: '30.0.0', knip: '^6.0.0', '@scope/tool': '1.0.0' },
};
const APP_ROUTES = {
  [`${REGISTRY}/react`]: npmDocument({ '19.0.0': 40, '20.0.0': 10 }),
  [`${REGISTRY}/left-pad`]: npmDocument({ '1.0.0': 20, '1.1.0': 5 }),
  [`${REGISTRY}/fsevents`]: npmDocument({ '2.3.3': 400 }),
  [`${REGISTRY}/jest`]: npmDocument({ '30.0.0': 95, '30.1.0': 10 }),
  [`${REGISTRY}/@scope%2ftool`]: npmDocument({ '1.0.0': 80, '1.1.0': 10 }),
};

test('runtime pins are held to 30 days and dev pins to 90, a newer major counting, one inside its cooldown not', async () => {
  const root = tree({ 'package.json': APP });
  const result = await run([], { cwd: root, routes: APP_ROUTES });
  assert.equal(result.code, 1);
  assert.equal(
    result.stdout,
    [
      '  STALE    react 19.0.0 (2026-10-22) is 40 days old; newer: 20.0.0 (2026-11-21); limit 30 days for a runtime dependency',
      '  STALE    jest 30.0.0 (2026-08-28) is 95 days old; newer: 30.1.0 (2026-11-21); limit 90 days for a dev dependency',
      '  skipped  knip: ^6.0.0 is not an exact version, so it has no age',
      '',
    ].join('\n'),
  );
  assert.equal(
    result.stderr,
    '::error::2 pinned versions are older than their limit while a newer release exists: react, jest\n',
  );
  assert.equal(result.calls[0]?.init.headers.accept, 'application/json');
});

test('--dev counts every dependency as development, --dev-only reads devDependencies alone', async () => {
  const root = tree({ 'package.json': APP });
  const dev = await run(['--root', root, '--dev'], { routes: APP_ROUTES });
  assert.equal(dev.code, 1);
  assert.doesNotMatch(dev.stdout, /react/, 'react at 40 days is inside the dev limit');
  assert.match(dev.stdout, /jest 30\.0\.0/);
  const devOnly = await run(['--root', root, '--dev-only', '--dev'], { routes: APP_ROUTES });
  assert.equal(devOnly.code, 1);
  assert.deepEqual(
    devOnly.calls.map((call) => call.url),
    [`${REGISTRY}/jest`, `${REGISTRY}/@scope%2ftool`],
    'dependencies are never read',
  );
});

test('--dev-days, --runtime-days and the three cooldown flags set the limits', async () => {
  const root = tree({ 'package.json': APP });
  const loose = await run(['--root', root, '--runtime-days', '60', '--dev-days', '100'], { routes: APP_ROUTES });
  assert.equal(loose.code, 0);
  assert.equal(
    loose.stdout,
    '  skipped  knip: ^6.0.0 is not an exact version, so it has no age\ndependency ages ok (5 checked, 0 held, 1 skipped)\n',
  );
  const cooled = await run(['--root', root, '--dev-cooldown-days', '30', '--runtime-cooldown-days', '30'], {
    routes: APP_ROUTES,
  });
  assert.equal(cooled.code, 0, 'no newer release is out of a 30-day cooldown');
  const defaults = await run(['--root', root, '--runtime-days', '10', '--dev-days', '30'], { routes: APP_ROUTES });
  assert.doesNotMatch(defaults.stdout, /left-pad/, 'left-pad 1.1.0, 5 days old, is inside the 7-day cooldown');
  const tight = await run(
    ['--root', root, '--runtime-days', '10', '--dev-days', '30', '--runtime-cooldown-days', '0'],
    { routes: APP_ROUTES },
  );
  assert.equal(tight.code, 1);
  assert.match(
    tight.stdout,
    /left-pad 1\.0\.0 .* is 20 days old; newer: 1\.1\.0 .*; limit 10 days for a runtime dependency/,
  );
  assert.match(
    tight.stdout,
    /@scope\/tool 1\.0\.0 .* is 80 days old; newer: 1\.1\.0 .*; limit 30 days for a dev dependency/,
  );
  const patchRoot = tree({ 'package.json': { devDependencies: { jest: '1.0.0' } } });
  const patchRoutes = { [`${REGISTRY}/jest`]: npmDocument({ '1.0.0': 100, '1.0.1': 3 }) };
  assert.equal(
    (await run(['--root', patchRoot], { routes: patchRoutes })).code,
    1,
    'a 3-day-old patch is out of the 1-day default',
  );
  assert.equal(
    (await run(['--root', patchRoot, '--patch-cooldown-days', '5'], { routes: patchRoutes })).code,
    0,
    'and inside a 5-day one',
  );
});

test('a prerelease pinned through an alias is read as the package it names', async () => {
  const root = tree({ 'package.json': { devDependencies: { '@typescript/native': 'npm:typescript@7.1.0-beta' } } });
  const nightly = { '7.1.0-beta': 120, '7.1.0-dev.20261120': 11, '6.0.3': 10 };
  const fine = await run(['--root', root], { routes: { [`${REGISTRY}/typescript`]: npmDocument(nightly) } });
  assert.equal(fine.code, 0, fine.stdout);
  assert.equal(fine.calls[0]?.url, `${REGISTRY}/typescript`);
  const released = await run(['--root', root], {
    routes: { [`${REGISTRY}/typescript`]: npmDocument({ ...nightly, '7.1.0': 8 }) },
  });
  assert.equal(released.code, 1);
  assert.match(
    released.stdout,
    /STALE {4}@typescript\/native \(npm:typescript\) 7\.1\.0-beta \(2026-08-03\) is 120 days old; newer: 7\.1\.0 /,
  );
});

test('a runtime prerelease fails until an exception names it, a development one never does, and a stale one stays stale', async () => {
  const routes = {
    [`${REGISTRY}/wallet`]: npmDocument({ '1.9.0': 300, '2.0.0-beta.3': 10 }),
    [`${REGISTRY}/maps`]: npmDocument({ '3.0.0-rc.1': 5 }),
    [`${REGISTRY}/charts`]: npmDocument({ '4.0.0-beta': 100, '4.0.0': 40 }),
    [`${REGISTRY}/typescript`]: npmDocument({ '7.1.0-beta': 10 }),
  };
  const manifest = {
    dependencies: { wallet: '2.0.0-beta.3', charts: '4.0.0-beta', screenguard: '^2.0.0-beta5' },
    optionalDependencies: { maps: '3.0.0-rc.1' },
    devDependencies: { '@typescript/native': 'npm:typescript@7.1.0-beta' },
  };
  const bare = await run(['--root', tree({ 'package.json': manifest })], { routes });
  assert.equal(bare.code, 1);
  assert.equal(
    bare.stdout,
    [
      '  PRERELEASE wallet 2.0.0-beta.3 is a prerelease among the runtime dependencies: ' +
        'pin a stable release, or name it in the dependencyAge section of app-tooling.json with the reason it ships',
      '  STALE    charts 4.0.0-beta (2026-08-23) is 100 days old; newer: 4.0.0 (2026-10-22); limit 30 days for a runtime dependency',
      // A range has no age, but its prerelease bound is what the lockfile holds.
      '  PRERELEASE screenguard ^2.0.0-beta5 is a prerelease among the runtime dependencies: ' +
        'pin a stable release, or name it in the dependencyAge section of app-tooling.json with the reason it ships',
      '  PRERELEASE maps 3.0.0-rc.1 is a prerelease among the runtime dependencies: ' +
        'pin a stable release, or name it in the dependencyAge section of app-tooling.json with the reason it ships',
      '',
    ].join('\n'),
  );
  assert.equal(
    bare.stderr,
    '::error::1 pinned versions are older than their limit while a newer release exists: charts\n' +
      '::error::3 runtime dependencies are prereleases no dependencyAge exception names: wallet, screenguard, maps\n',
  );

  const named = await run(
    [
      '--root',
      tree({
        'package.json': { dependencies: { wallet: '2.0.0-beta.3' }, optionalDependencies: { maps: '3.0.0-rc.1' } },
        'app-tooling.json': {
          dependencyAge: {
            exceptions: [
              { name: 'wallet', version: '2.0.0-beta.3', reason: 'the self-custodial wallet needs the beta API' },
              { name: 'maps', reason: 'was waiting on the rc', until: '2026-11-30' },
            ],
          },
        },
      }),
    ],
    { routes },
  );
  assert.equal(named.code, 1, 'a lapsed exception allows nothing');
  assert.equal(
    named.stdout,
    [
      '  allowed  wallet 2.0.0-beta.3, a prerelease that ships: the self-custodial wallet needs the beta API',
      '  PRERELEASE maps 3.0.0-rc.1 is a prerelease among the runtime dependencies: ' +
        'pin a stable release, or name it in the dependencyAge section of app-tooling.json with the reason it ships',
      '  note     the dependencyAge exception "maps" lapsed on 2026-11-30; renew it with a reason or move the pin',
      '',
    ].join('\n'),
  );

  const allowed = await run(
    [
      '--root',
      tree({
        'package.json': {
          dependencies: { wallet: '2.0.0-beta.3', screenguard: '^2.0.0-beta5' },
          devDependencies: { '@typescript/native': 'npm:typescript@7.1.0-beta' },
        },
        'app-tooling.json': {
          dependencyAge: {
            exceptions: [
              { name: 'wallet', reason: 'the beta API' },
              { name: 'screenguard', version: '^2.0.0-beta5', reason: 'the 2.0 screen protection' },
            ],
          },
        },
      }),
    ],
    { routes },
  );
  assert.equal(allowed.code, 0, allowed.stdout);
  assert.equal(
    allowed.stdout,
    '  allowed  wallet 2.0.0-beta.3, a prerelease that ships: the beta API\n' +
      '  allowed  screenguard ^2.0.0-beta5, a prerelease that ships: the 2.0 screen protection\n' +
      'dependency ages ok (3 checked, 0 held, 2 prerelease(s) allowed, 0 skipped)\n',
  );

  const moved = await run(
    [
      '--root',
      tree({
        'package.json': { dependencies: { wallet: '1.9.0' } },
        'app-tooling.json': { dependencyAge: { exceptions: [{ name: 'wallet', reason: 'the beta API' }] } },
      }),
    ],
    { routes },
  );
  assert.equal(moved.code, 0, moved.stdout);
  assert.match(moved.stdout, /note {5}the dependencyAge exception "wallet" holds nothing stale; it can go/);

  const asDev = await run(['--root', tree({ 'package.json': { dependencies: { wallet: '2.0.0-beta.3' } } }), '--dev'], {
    routes,
  });
  assert.equal(asDev.code, 0, `--dev counts every dependency as development: ${asDev.stdout}`);
});

test('deprecated versions, versions without a date and keys that are not versions never count', async () => {
  const document = npmDocument({ '1.0.0': 200, '1.1.0': 10 }, ['1.1.0']);
  document.versions['1.2.0'] = {};
  document.versions.latest = {};
  const root = tree({ 'package.json': { devDependencies: { thing: '1.0.0' } } });
  const result = await run(['--root', root], { routes: { [`${REGISTRY}/thing`]: document } });
  assert.equal(result.code, 0, result.stdout);
});

test('exception rules in app-tooling.json hold a stale pin with their reason, by name, pattern, alias or version, until their day', async () => {
  const stale = (name: string) => [`${REGISTRY}/${name}`, npmDocument({ '1.0.0': 200, '2.0.0': 20 })];
  const root = tree({
    'package.json': {
      dependencies: { 'expo-router': '1.0.0', 'expo-font': '2.0.0', left: '1.0.0', lapsed: '1.0.0' },
      devDependencies: { jest: '1.0.0', knip: '2.0.0', '@typescript/native': 'npm:typescript@1.0.0' },
    },
    'app-tooling.json': {
      dependencyAge: {
        exceptions: [
          { name: 'jest', reason: 'waiting on a fix', version: '1.0.0' },
          { name: 'expo-*', reason: 'the Expo SDK picks it' },
          { name: 'typescript', reason: 'held through its alias', until: '2026-12-01' },
          { name: 'knip', reason: 'no longer needed' },
          { name: 'left', reason: 'an old version', version: '0.9.0' },
          { name: 'lodash', reason: 'gone' },
          { name: 'lapsed', reason: 'was waiting', until: '2026-11-30' },
        ],
      },
    },
  });
  const routes = Object.fromEntries([
    stale('expo-router'),
    stale('jest'),
    stale('typescript'),
    stale('left'),
    stale('lapsed'),
  ]);
  routes[`${REGISTRY}/expo-font`] = npmDocument({ '2.0.0': 20 });
  routes[`${REGISTRY}/knip`] = npmDocument({ '2.0.0': 20 });
  const result = await run(['--root', root], { routes });
  assert.equal(result.code, 1);
  const old = '(2026-05-15) is 200 days old; newer: 2.0.0 (2026-11-11)';
  assert.equal(
    result.stdout,
    [
      `  held     expo-router 1.0.0 ${old}; limit 30 days for a runtime dependency; held: the Expo SDK picks it`,
      `  STALE    left 1.0.0 ${old}; limit 30 days for a runtime dependency`,
      `  STALE    lapsed 1.0.0 ${old}; limit 30 days for a runtime dependency`,
      `  held     jest 1.0.0 ${old}; limit 90 days for a dev dependency; held: waiting on a fix`,
      `  held     @typescript/native (npm:typescript) 1.0.0 ${old}; limit 90 days for a dev dependency; held: held through its alias`,
      '  note     the dependencyAge exception "knip" holds nothing stale; it can go',
      '  note     the dependencyAge exception "left" at 0.9.0 matches no pin; it can go',
      '  note     the dependencyAge exception "lodash" matches no pin; it can go',
      '  note     the dependencyAge exception "lapsed" lapsed on 2026-11-30; renew it with a reason or move the pin',
      '',
    ].join('\n'),
  );
  assert.match(
    result.stderr,
    /^::error::2 pinned versions are older than their limit while a newer release exists: left, lapsed\n$/,
  );
});

test('a rule name matches as a whole, * for any run of characters and every other character literally', () => {
  assert.equal(nameMatches('expo-*', 'expo-router'), true);
  assert.equal(nameMatches('@expo/*', '@expo/vector-icons'), true);
  assert.equal(nameMatches('expo-*', 'react-expo-x'), false);
  assert.equal(nameMatches('a.b', 'aXb'), false);
  assert.equal(nameMatches('a.b', 'a.b'), true);
});

test('an app-tooling.json the rules cannot be read from is a usage error', async () => {
  const root = tree({ 'package.json': {}, 'app-tooling.json': { dependencyAge: { exceptions: [{ name: 'jest' }] } } });
  const result = await run(['--root', root]);
  assert.equal(result.code, 2);
  assert.match(
    result.stderr,
    /^check-dependency-age: app-tooling\.json: "dependencyAge\.exceptions\[0\]" needs a reason: a non-empty string/,
  );
});

test('with no file named, ./package.json is read, and a manifest without dependencies checks nothing', async () => {
  const root = tree({ 'package.json': { name: 'empty' } });
  assert.deepEqual(await run([], { cwd: root }), {
    code: 0,
    stdout: 'dependency ages ok (0 checked, 0 held, 0 skipped)\n',
    stderr: '',
    calls: [],
  });
});

const VERSIONS = {
  tools: {
    yq: { version: '4.54.1', match: 'exact', release: { repository: 'mikefarah/yq', tagPrefix: 'v' } },
    plain: { version: '1.0.0', match: 'exact', release: { repository: 'someone/plain' } },
    odd: { version: 'nightly', match: 'exact' },
  },
};
const YQ_RELEASES = [
  { tag_name: 'v4.60.0', published_at: daysAgo(1), draft: true, prerelease: false },
  { tag_name: 'v4.59.0-rc1', published_at: daysAgo(2), draft: false, prerelease: false },
  { tag_name: 'v4.58.0', published_at: daysAgo(3), draft: false, prerelease: true },
  { tag_name: 'v4.55.0', published_at: daysAgo(30), draft: false, prerelease: false },
  { tag_name: 'v4.54.1', published_at: daysAgo(100), draft: false, prerelease: false },
  { tag_name: 'docs-2026', published_at: daysAgo(5), draft: false, prerelease: false },
  { tag_name: 'vnext', published_at: daysAgo(5), draft: false, prerelease: false },
  { tag_name: 'v9.0.0', published_at: null, draft: false, prerelease: false },
];

test('versions.json tools are read against GitHub releases', async () => {
  const root = tree({ 'versions.json': VERSIONS });
  const routes = {
    [`${GITHUB}/mikefarah/yq/releases?per_page=100`]: YQ_RELEASES,
    [`${GITHUB}/someone/plain/releases?per_page=100`]: [],
    [`${GITHUB}/someone/plain/releases/tags/1.0.0`]: { tag_name: '1.0.0', published_at: daysAgo(500) },
  };
  const result = await run(['--versions-json', path.join(root, 'versions.json')], {
    routes,
    env: { GITHUB_TOKEN: 'secret' },
  });
  assert.equal(result.code, 1);
  assert.equal(
    result.stdout,
    [
      '  STALE    yq (mikefarah/yq) 4.54.1 (2026-08-23) is 100 days old; newer: 4.55.0 (2026-11-01); limit 90 days for a dev dependency',
      '  skipped  odd (versions.json): nightly is not a version or a line, so it has no age',
      '',
    ].join('\n'),
  );
  assert.equal(
    result.stderr,
    '::error::1 pinned versions are older than their limit while a newer release exists: yq\n',
  );
  assert.equal(result.calls.length, 3, 'yq dated from its list, plain from its own tag');
  for (const call of result.calls) {
    assert.equal(call.init.headers.authorization, 'Bearer secret');
    assert.equal(call.init.headers['user-agent'], 'check-dependency-age');
  }
  const anonymous = await run(['--versions-json', path.join(root, 'versions.json')], { routes });
  assert.equal(anonymous.calls[0]?.init.headers.authorization, undefined);
});

test('a versions.json without tools checks nothing, and a tool without a release is a usage error', async () => {
  const root = tree({ 'empty.json': {}, 'bare.json': { tools: { yq: { version: '4.54.1', match: 'exact' } } } });
  assert.equal((await run(['--versions-json', path.join(root, 'empty.json')])).code, 0);
  const bare = await run(['--versions-json', path.join(root, 'bare.json')]);
  assert.equal(bare.code, 2);
  assert.match(bare.stderr, /yq has no release\.repository, so its release dates cannot be read/);
});

test('a release found by its tag without a publish date is a registry error', async () => {
  const root = tree({ 'versions.json': { tools: { plain: VERSIONS.tools.plain } } });
  const routes = {
    [`${GITHUB}/someone/plain/releases?per_page=100`]: [],
    [`${GITHUB}/someone/plain/releases/tags/1.0.0`]: { tag_name: '1.0.0' },
  };
  const result = await run(['--versions-json', path.join(root, 'versions.json')], { routes });
  assert.equal(result.code, 2);
  assert.equal(
    result.stderr,
    'check-dependency-age: registry error: the release 1.0.0 of someone/plain has no publish date\n',
  );
});

test('registry and network failures exit 2, naming what could not be read', async () => {
  const root = tree({ 'package.json': { devDependencies: { jest: '30.0.0' } } });
  const url = `${REGISTRY}/jest`;
  const cases = [
    [{}, `check-dependency-age: reading the npm registry entry of jest: ${url} answered 404\n`],
    [
      { [url]: new Error('getaddrinfo ENOTFOUND') },
      `check-dependency-age: network error reading the npm registry entry of jest (${url}): getaddrinfo ENOTFOUND\n`,
    ],
    [
      { [url]: NOT_JSON },
      `check-dependency-age: reading the npm registry entry of jest: ${url} did not answer JSON (Unexpected token <)\n`,
    ],
    [
      { [url]: npmDocument({ '29.0.0': 400 }) },
      `check-dependency-age: registry error: jest@30.0.0 is not in ${REGISTRY}\n`,
    ],
    [{ [url]: {} }, `check-dependency-age: registry error: jest@30.0.0 is not in ${REGISTRY}\n`],
  ] as [Record<string, unknown>, string][];
  for (const [routes, stderr] of cases) {
    const result = await run(['--root', root], { routes });
    assert.deepEqual([result.code, result.stdout, result.stderr], [2, '', stderr]);
  }
});

test('--registry is read without its trailing slash, and a document without versions has no newer release', async () => {
  const root = tree({ 'package.json': { devDependencies: { jest: '30.0.0' } } });
  const routes = { 'https://npm.example/jest': { time: { '30.0.0': daysAgo(400) } } };
  const result = await run(['--root', root, '--registry', 'https://npm.example/'], { routes });
  assert.equal(result.code, 0, result.stderr);
});

test('a bad flag, a limit that is not a whole number, a missing file or one that is not JSON is a usage error', async () => {
  const root = tree({ 'broken.json': '{ nope' });
  const usage = ' (check-dependency-age --help shows the usage)\n';
  assert.deepEqual(await run(['--nope']), {
    code: 2,
    stdout: '',
    stderr: `check-dependency-age: Unknown option '--nope'${usage}`,
    calls: [],
  });
  assert.equal(
    (await run(['--runtime-days', 'thirty'])).stderr,
    `check-dependency-age: --runtime-days takes a whole number of days, not thirty${usage}`,
  );
  assert.equal((await run(['stray'])).code, 2);
  const missing = await run(['--root', path.join(root, 'nowhere')]);
  assert.equal(missing.code, 2);
  assert.match(missing.stderr, /^check-dependency-age: cannot read .*nowhere\/package\.json: ENOENT/);
  const broken = await run(['--package-json', path.join(root, 'broken.json')]);
  assert.equal(broken.code, 2);
  assert.match(broken.stderr, /cannot read .*broken\.json: /);
});

test('main answers --help with its usage on stdout and exit 0, before anything else', async () => {
  const result = await run(['--nope', '--help']);
  assert.equal(result.code, 0);
  assert.match(result.stdout, /^ +check-dependency-age(?: |$)/m);
  assert.equal(result.stderr, '');
});

test('the package publishes it as a program', () => {
  const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
  assert.equal(pkg.bin['check-dependency-age'], './dist/bin/check-dependency-age.mjs');
  assert.ok(pkg.files.includes('dist'));
});

test('a line is a version every release of it precedes, and only a line parses as one', () => {
  assert.deepEqual(parseLine('3.3'), { text: '3.3', core: [3, 3, Infinity], pre: [], line: [3, 3] });
  assert.deepEqual(parseLine(26)?.core, [26, Infinity, Infinity]);
  assert.equal(parseLine('3.3.1'), null);
  assert.equal(parseLine('nightly'), null);
  assert.equal(
    countsAsNewer(v('3.3.14'), false, parseLine('3.3') as Version),
    false,
    'a patch of the line is the line',
  );
  assert.equal(countsAsNewer(v('3.4.0'), false, parseLine('3.3') as Version), true);
  assert.equal(
    countsAsNewer(v('4.1.0-preview1'), true, parseLine('3.3') as Version),
    false,
    'a prerelease never counts against a line',
  );
});

test('toolPins reads each mise entry with a version of its own and each shell entry with a release', () => {
  const release = { repository: 'o/r', tagPrefix: 'v' };
  const pins = toolPins(
    {
      mise: [
        { tool: 'shared' },
        { tool: 'jq', version: '1.8.2', release },
        { tool: 'ruby', version: '3.3', release: { ...release, tagSeparator: '_' } },
      ],
      shell: [
        { name: 'SOME_SHA', value: 'abc' },
        { name: 'MAESTRO_VERSION', value: '2.12.0', release },
      ],
    },
    'versions.json',
  );
  assert.deepEqual(
    (pins as RegistryPin[]).map(({ name, version, tagSeparator }) => [name, version?.text, tagSeparator]),
    [
      ['jq', '1.8.2', '.'],
      ['ruby', '3.3', '_'],
      ['MAESTRO_VERSION', '2.12.0', '.'],
    ],
  );
  assert.throws(
    () => toolPins({ mise: [{ tool: 'act', version: '0.2.92' }] }, 'v.json'),
    /v\.json: act has no release\.repository/,
  );
});

test('toolPins reads an npm: mise entry against the npm registry as its package, whatever its release says, and skips one with no exact version', () => {
  const release = { repository: 'microsoft/TypeScript', tagPrefix: 'v' };
  const [beta, line] = toolPins(
    {
      mise: [
        { tool: 'npm:typescript', version: '7.1.0-beta', release },
        { tool: 'npm:@biomejs/biome', version: '2' },
      ],
    },
    'versions.json',
  ) as [RegistryPin, RegistryPin];
  assert.deepEqual(
    [beta.source, beta.kind, beta.name, beta.registryName, beta.version?.text],
    ['npm', 'dev', 'npm:typescript', 'typescript', '7.1.0-beta'],
  );
  assert.equal(beta.repository, undefined);
  assert.deepEqual(
    [line.source, line.registryName, line.skip],
    ['npm', '@biomejs/biome', 'npm:@biomejs/biome@2 is not an exact version, so it has no age'],
  );
});

test('a line pin is as old as its first release, read from the list or by its own tag, and a newer line makes it stale', async () => {
  const ruby = {
    tool: 'ruby',
    version: '3.3',
    release: { repository: 'ruby/ruby', tagPrefix: 'v', tagSeparator: '_' },
  };
  const root = tree({ 'versions.json': { mise: [ruby] }, 'new.json': { mise: [{ ...ruby, version: '4.0' }] } });
  const list = [
    { tag_name: 'v4.0.10', published_at: daysAgo(13), prerelease: false },
    { tag_name: 'v3_3_14', published_at: daysAgo(13), prerelease: false },
    { tag_name: 'v4_0_0', published_at: daysAgo(340), prerelease: false },
    { tag_name: 'v4.1.0-preview1', published_at: daysAgo(50), prerelease: true },
  ];
  const routes = {
    [`${GITHUB}/ruby/ruby/releases?per_page=100`]: list,
    [`${GITHUB}/ruby/ruby/releases/tags/v3_3_0`]: { tag_name: 'v3_3_0', published_at: daysAgo(1061) },
  };
  const stale = await run(['--versions-json', path.join(root, 'versions.json')], { routes });
  assert.equal(stale.code, 1);
  assert.equal(
    stale.stdout,
    '  STALE    ruby (ruby/ruby) 3.3 (2024-01-05) is 1061 days old; newer: 4.0.10 (2026-11-18); limit 90 days for a dev dependency\n',
  );
  assert.equal(
    stale.calls[1]?.url,
    `${GITHUB}/ruby/ruby/releases/tags/v3_3_0`,
    'the first release, by its own tag with the separator',
  );
  const current = await run(['--versions-json', path.join(root, 'new.json')], { routes });
  assert.equal(current.code, 0, current.stdout);
  assert.equal(current.calls.length, 1, '4.0.0 is in the list, its underscores read as dots');
});

test('a major pin is a line: Node 26 is stale only once a newer LTS major is out, and pnpm 12 once 13 is', async () => {
  const lts = (tag: string, age: number, codename: string) => ({
    tag_name: tag,
    published_at: daysAgo(age),
    draft: false,
    prerelease: false,
    name: `Version ${tag.slice(1)} '${codename}' (LTS)`,
  });
  const current = (tag: string, age: number) => ({
    tag_name: tag,
    published_at: daysAgo(age),
    draft: false,
    prerelease: false,
    name: `Version ${tag.slice(1)} (Current)`,
  });
  const today = [
    lts('v26.14.0', 1, 'Lithium'),
    current('v27.3.0', 20),
    current('v27.0.0', 200),
    current('v26.0.0', 210),
  ];
  const root = tree({
    'versions.json': {
      tools: {
        node: {
          version: '26',
          match: 'major',
          release: { repository: 'nodejs/node', tagPrefix: 'v', nameIncludes: '(LTS)' },
        },
        pnpm: { version: '12', match: 'major', release: { repository: 'pnpm/pnpm', tagPrefix: 'v' } },
      },
    },
  });
  const file = path.join(root, 'versions.json');
  const pnpm = (releases: unknown[]) => ({ [`${GITHUB}/pnpm/pnpm/releases?per_page=100`]: releases });
  const odd = await run(['--versions-json', file], {
    routes: {
      [`${GITHUB}/nodejs/node/releases?per_page=100`]: today,
      ...pnpm([current('v12.25.1', 2), current('v12.0.0', 97)]),
    },
  });
  assert.equal(odd.code, 0, `an odd major is never LTS, and 12 is pnpm's newest: ${odd.stdout}`);
  const later = [lts('v28.2.0', 10, 'Mendelevium'), current('v28.0.0', 150), ...today];
  const stale = await run(['--versions-json', file], {
    routes: {
      [`${GITHUB}/nodejs/node/releases?per_page=100`]: later,
      ...pnpm([current('v13.0.0', 8), current('v12.0.0', 97)]),
    },
  });
  assert.equal(stale.code, 1);
  assert.equal(
    stale.stdout,
    [
      '  STALE    node (nodejs/node) 26 (2026-05-05) is 210 days old; newer: 28.2.0 (2026-11-21); limit 90 days for a dev dependency',
      '  STALE    pnpm (pnpm/pnpm) 12 (2026-08-26) is 97 days old; newer: 13.0.0 (2026-11-23); limit 90 days for a dev dependency',
      '',
    ].join('\n'),
    'the LTS 28.2.0 counts, the Current 28.0.0 does not; 26 is dated by 26.0.0, which is not LTS',
  );
});

test('every tool in the package versions.json names the repository it is released from', () => {
  const table = JSON.parse(
    readFileSync(new URL('../../versions.json', import.meta.url), 'utf8'),
  ) as Required<VersionsTable>;
  for (const [name, tool] of Object.entries(table.tools)) {
    assert.match(tool.release?.repository ?? '', /^[\w.-]+\/[\w.-]+$/, `${name} has no release.repository`);
    assert.equal(typeof tool.release?.tagPrefix, 'string', `${name} has no release.tagPrefix`);
  }
  const entries: { tool?: string; name?: string; release?: ReleaseSource }[] = [
    ...table.mise.filter((e) => e.version !== undefined),
    table.shell.find((e) => e.name === 'MAESTRO_VERSION') as (typeof table.shell)[number],
  ];
  for (const entry of entries) {
    assert.match(
      entry.release?.repository ?? '',
      /^[\w.-]+\/[\w.-]+$/,
      `${entry.tool ?? entry.name} has no release.repository`,
    );
  }
});

const FLAKE_LOCK = {
  root: 'root',
  version: 7,
  nodes: {
    root: { inputs: { nixpkgs: 'nixpkgs', 'nixpkgs-stable': 'nixpkgs_2', utils: ['nixpkgs', 'utils'] } },
    nixpkgs: {
      locked: {
        type: 'github',
        owner: 'NixOS',
        repo: 'nixpkgs',
        rev: 'a'.repeat(40),
        lastModified: Date.parse(daysAgo(135)) / 1000,
      },
      original: { type: 'github', owner: 'NixOS', repo: 'nixpkgs', ref: 'nixos-unstable' },
    },
    nixpkgs_2: {
      locked: {
        type: 'github',
        owner: 'NixOS',
        repo: 'nixpkgs',
        rev: 'b'.repeat(40),
        lastModified: Date.parse(daysAgo(333)) / 1000,
      },
      original: { type: 'github', owner: 'NixOS', repo: 'nixpkgs', ref: 'nixos-25.05' },
    },
  },
};
const commit = (sha: string, age: number) => ({ sha, commit: { committer: { date: daysAgo(age) } } });

test('a flake.lock at the root is checked with the package.json, its stale inputs printed and held like any pin', async () => {
  const root = tree({
    'package.json': {},
    'flake.lock': FLAKE_LOCK,
    'app-tooling.json': {
      dependencyAge: {
        exceptions: [{ name: 'nixpkgs-stable', version: 'nixos-25.05', reason: 'moves with the next release' }],
      },
    },
  });
  const nixpkgs = `${GITHUB}/NixOS/nixpkgs`;
  const routes = {
    [`${nixpkgs}/commits?sha=nixos-unstable&until=${daysAgo(7)}&per_page=1`]: [commit('c'.repeat(40), 8)],
    [nixpkgs]: { default_branch: 'master' },
    [`${nixpkgs}/git/matching-refs/heads/nixos-`]: [
      { ref: 'refs/heads/nixos-25.11' },
      { ref: 'refs/heads/nixos-unstable' },
    ],
    [`${nixpkgs}/compare/master...nixos-25.11?per_page=1`]: { merge_base_commit: commit('d'.repeat(40), 200) },
    [`${nixpkgs}/compare/master...nixos-25.05?per_page=1`]: { merge_base_commit: commit('e'.repeat(40), 380) },
  };
  const result = await run(['--root', root], { routes, env: { GITHUB_TOKEN: 'secret' } });
  assert.equal(result.code, 1, result.stderr);
  assert.equal(
    result.stdout,
    [
      `  STALE    nixpkgs (NixOS/nixpkgs) nixos-unstable@aaaaaaa (${daysAgo(135).slice(0, 10)}) is 135 days old; newer: nixos-unstable@ccccccc (${daysAgo(8).slice(0, 10)}); limit 90 days for a dev dependency`,
      `  held     nixpkgs-stable (NixOS/nixpkgs) nixos-25.05 (${daysAgo(380).slice(0, 10)}) is 380 days old; newer: nixos-25.11 (${daysAgo(200).slice(0, 10)}); limit 90 days for a dev dependency; held: moves with the next release`,
      '',
    ].join('\n'),
  );
  assert.equal(
    result.stderr,
    '::error::1 pinned versions are older than their limit while a newer release exists: nixpkgs\n',
  );
  assert.ok(
    result.calls.every((call) => call.init.headers.authorization === 'Bearer secret'),
    'every GitHub call carries the token',
  );
});

test('--flake-lock names a flake.lock alone; a root without one checks only its package.json', async () => {
  const root = tree({
    'package.json': {},
    'other.lock': { nodes: { root: { inputs: { here: 'here' } }, here: { locked: { type: 'path', path: '.' } } } },
  });
  const named = await run(['--flake-lock', path.join(root, 'other.lock')], { cwd: root });
  assert.deepEqual(named, {
    code: 0,
    stdout:
      '  skipped  here (other.lock): a path input has no release dates to read; only github inputs are checked\ndependency ages ok (0 checked, 0 held, 1 skipped)\n',
    stderr: '',
    calls: [],
  });
  assert.equal(
    (await run([], { cwd: root })).stdout,
    'dependency ages ok (0 checked, 0 held, 0 skipped)\n',
    'no ./flake.lock, nothing more read',
  );
});

test('runs as a program', () => {
  const result = spawnSync(process.execPath, [BIN, '--help'], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /check-dependency-age \[--root DIR\]/);
});
