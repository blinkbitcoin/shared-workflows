import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import {
  e2eRuns,
  expoPlatforms,
  PLATFORM_NAMES,
  type PlatformScope,
  platformScope,
} from '../../src/lib/doctor-scope.mts';

/** A consumer as check-contract's readConsumer gives it, with only what the scope reads. */
const consumer = ({
  deps = { expo: '~58.0.0', 'react-native': '0.85.3' },
  stack = 'expo',
  uses = [],
  inputs = {},
  pkg = {},
}: {
  deps?: Record<string, string>;
  stack?: string;
  uses?: string[];
  inputs?: Record<string, string>;
  pkg?: object | null;
} = {}) => ({
  root: '/app',
  pkg,
  deps,
  stack: { stack },
  uses: new Set(uses),
  inputs: new Map(Object.entries(inputs)),
});

/** Files under /app, as `exists` and `read` see them. */
const files = (contents: Record<string, string> = {}) => ({
  exists: (file: string) =>
    Object.keys(contents).some(
      (name) => file === path.join('/app', name) || file.startsWith(`${path.join('/app', name)}/`),
    ),
  read: (file: string) => contents[path.relative('/app', file)] ?? null,
});

const levels = (scope: PlatformScope) =>
  Object.fromEntries(Object.entries(scope).map(([name, { level }]) => [name, level]));

test('the platform names are the ones a person reads', () => {
  assert.deepEqual(PLATFORM_NAMES, { ios: 'iOS', android: 'Android' });
});

test("expoPlatforms reads app.json's expo.platforms, and is null for anything else", () => {
  const read = (text: string | null) => () => text;
  assert.deepEqual(expoPlatforms('/app', read('{"expo":{"platforms":["android","web"]}}')), ['android', 'web']);
  assert.equal(expoPlatforms('/app', read(null)), null);
  assert.equal(expoPlatforms('/app', read('{ nope')), null);
  assert.equal(expoPlatforms('/app', read('{"expo":{"name":"app"}}')), null);
  assert.equal(expoPlatforms('/app', read('null')), null);
  assert.equal(expoPlatforms('/app', read('{"expo":{"platforms":"ios"}}')), null);
});

test("e2eRuns follows test-e2e.yml's defaults, a literal input, and counts an expression or an unreadable with: as on", () => {
  const inputs = (entries: Record<string, string>) => new Map(Object.entries(entries));
  assert.equal(e2eRuns(inputs({}), 'android'), true);
  assert.equal(e2eRuns(inputs({}), 'ios'), false);
  assert.equal(e2eRuns(inputs({ 'test-e2e.yml:ios': '' }), 'ios'), false);
  assert.equal(e2eRuns(inputs({ 'test-e2e.yml:ios': 'true' }), 'ios'), true);
  assert.equal(e2eRuns(inputs({ 'test-e2e.yml:android': 'false' }), 'android'), false);
  assert.equal(e2eRuns(inputs({ 'test-e2e.yml:ios': "${{ vars.E2E_IOS == 'true' }}" }), 'ios'), true);
  assert.equal(e2eRuns(inputs({ 'test-e2e.yml:*': '${{ }}' }), 'ios'), true);
});

test('a mobile Expo app whose E2E runs both suites needs both platforms', () => {
  const scope = platformScope(
    consumer({ uses: ['check.yml', 'test-e2e.yml'], inputs: { 'test-e2e.yml:ios': 'true' } }),
    { platform: 'darwin', ...files() },
  );
  assert.deepEqual(scope, {
    ios: { level: 'required', reason: 'test-e2e.yml builds iOS' },
    android: { level: 'required', reason: 'test-e2e.yml builds Android' },
    app: { level: 'required', reason: 'test-e2e.yml builds iOS' },
  });
});

test('a bare app with both native projects and the release workflows needs both platforms', () => {
  const app = consumer({
    deps: { 'react-native': '0.85.3' },
    stack: 'bare',
    uses: ['build-ios.yml', 'build-android.yml'],
  });
  const scope = platformScope(app, { platform: 'darwin', ...files({ ios: '', android: '' }) });
  assert.deepEqual(levels(scope), { ios: 'required', android: 'required', app: 'required' });
  assert.equal(scope.ios.reason, 'build-ios.yml builds iOS');
  assert.equal(scope.android.reason, 'build-android.yml builds Android');
  const internal = platformScope(
    { ...app, uses: new Set(['publish-internal.yml']) },
    { platform: 'darwin', ...files({ ios: '', android: '' }) },
  );
  assert.deepEqual(levels(internal), { ios: 'required', android: 'required', app: 'required' });
});

test('a repository with no react-native or expo dependency builds no native app', () => {
  const why = 'package.json has no react-native or expo dependency';
  assert.deepEqual(
    platformScope(consumer({ deps: { react: '19.2.0' }, stack: 'bare', uses: ['test-e2e.yml'] }), {
      platform: 'darwin',
      ...files({ ios: '' }),
    }),
    {
      ios: { level: 'skip', reason: `no iOS build in this repository (${why})` },
      android: { level: 'skip', reason: `no Android build in this repository (${why})` },
      app: { level: 'skip', reason: `no React Native app in this repository (${why})` },
    },
  );
  const none = platformScope(consumer({ deps: {}, pkg: null }), { platform: 'darwin', ...files() });
  assert.deepEqual(none.app, {
    level: 'skip',
    reason: 'no React Native app in this repository (there is no package.json)',
  });
});

test('an Android-only bare app skips iOS, naming the missing project', () => {
  const app = consumer({ deps: { 'react-native': '0.85.3' }, stack: 'bare', uses: ['test-e2e.yml'] });
  const scope = platformScope(app, { platform: 'darwin', ...files({ android: '' }) });
  assert.deepEqual(scope, {
    ios: { level: 'skip', reason: 'no iOS build in this repository (there is no ios/ native project)' },
    android: { level: 'required', reason: 'test-e2e.yml builds Android' },
    app: { level: 'required', reason: 'test-e2e.yml builds Android' },
  });
});

test("an Expo app follows app.json's platforms: Android only, or web only", () => {
  const androidOnly = platformScope(consumer({ uses: ['test-e2e.yml'] }), {
    platform: 'darwin',
    ...files({ 'app.json': '{"expo":{"platforms":["android"]}}' }),
  });
  assert.deepEqual(levels(androidOnly), { ios: 'skip', android: 'required', app: 'required' });
  assert.equal(androidOnly.ios.reason, "no iOS build in this repository (app.json's expo.platforms leaves it out)");
  const webOnly = platformScope(consumer({ uses: ['build-web.yml'] }), {
    platform: 'darwin',
    ...files({ 'app.json': '{"expo":{"platforms":["web"]}}' }),
  });
  assert.deepEqual(levels(webOnly), { ios: 'skip', android: 'skip', app: 'skip' });
  assert.equal(
    webOnly.app.reason,
    "no iOS build in this repository (app.json's expo.platforms leaves it out); no Android build in this repository (app.json's expo.platforms leaves it out)",
  );
});

test('off a Mac iOS does not apply, whatever the callers build', () => {
  const scope = platformScope(consumer({ uses: ['build-ios.yml', 'build-android.yml'] }), {
    platform: 'linux',
    ...files(),
  });
  assert.deepEqual(scope.ios, { level: 'skip', reason: 'iOS builds need macOS, and this machine is linux' });
  assert.deepEqual(levels(scope), { ios: 'skip', android: 'required', app: 'required' });
});

test('a platform the app has but no caller builds in CI is optional', () => {
  const scope = platformScope(consumer({ uses: ['check.yml', 'test-unit.yml'] }), { platform: 'darwin', ...files() });
  assert.deepEqual(scope, {
    ios: { level: 'optional', reason: 'optional: no caller builds iOS in CI' },
    android: { level: 'optional', reason: 'optional: no caller builds Android in CI' },
    app: { level: 'optional', reason: 'optional: no caller builds iOS or Android in CI' },
  });
  // E2E with its Android suite switched off builds neither.
  const off = platformScope(consumer({ uses: ['test-e2e.yml'], inputs: { 'test-e2e.yml:android': 'false' } }), {
    platform: 'darwin',
    ...files(),
  });
  assert.deepEqual(levels(off), { ios: 'optional', android: 'optional', app: 'optional' });
  // The app's level is the higher of the two, whichever that is.
  const mixed = platformScope(consumer({ uses: ['test-e2e.yml'] }), { platform: 'linux', ...files() });
  assert.deepEqual(levels(mixed), { ios: 'skip', android: 'required', app: 'required' });
  const optionalAndroid = platformScope(consumer({ uses: [] }), { platform: 'linux', ...files() });
  assert.deepEqual(levels(optionalAndroid), { ios: 'skip', android: 'optional', app: 'optional' });
});

test('a repository that could not be read has everything checked, iOS on a Mac only', () => {
  const why = 'the repository could not be read, so every tool is checked';
  assert.deepEqual(platformScope(null, { platform: 'darwin', ...files() }), {
    ios: { level: 'required', reason: why },
    android: { level: 'required', reason: why },
    app: { level: 'required', reason: why },
  });
  assert.deepEqual(levels(platformScope(null, { platform: 'linux', ...files() })), {
    ios: 'skip',
    android: 'required',
    app: 'required',
  });
});

test('platform defaults to the machine the doctor runs on', () => {
  const scope = platformScope(consumer({ uses: ['build-ios.yml'] }), files());
  assert.equal(scope.ios.level, process.platform === 'darwin' ? 'required' : 'skip');
});
