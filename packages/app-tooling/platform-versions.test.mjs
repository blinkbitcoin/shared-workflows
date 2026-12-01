// expo/platform-versions.mjs: the platform versions applied to an Expo app's
// configuration. Covered: the build properties they set; the configuration with
// nothing of its own, with an expo-build-properties entry of its own (as a
// tuple, and named bare), with values above them kept; and every value below
// one refused, naming its versions.json key.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { buildProperties, withPlatformVersions } from './expo/platform-versions.mjs';

const TABLE = JSON.parse(readFileSync(new URL('./versions.json', import.meta.url), 'utf8'));
const VERSIONS = {
  ios: { runner: 'xcode-27', xcode: '27.2', sdk: '27.2', deploymentTarget: '27.0' },
  android: { compileSdk: '37', targetSdk: '37', compileSdkPlatform: '37.0', buildTools: '37.0.0', emulatorApiLevel: '37.0' },
};
const PROPERTIES = { ios: { enableSceneSupport: true }, android: { compileSdkVersion: 37, targetSdkVersion: 37, buildToolsVersion: '37.0.0' } };

test('the build properties are the Android SDK versions and the iOS scene lifecycle', () => {
  assert.deepEqual(buildProperties(VERSIONS), PROPERTIES);
  assert.deepEqual(buildProperties().android.buildToolsVersion, TABLE.platforms.android.buildTools);
});

test('a configuration with nothing of its own gets the deployment target and the plugin entry', () => {
  const config = { name: 'App', ios: { bundleIdentifier: 'a.b' }, plugins: ['expo-router'] };
  assert.deepEqual(withPlatformVersions(config, VERSIONS), {
    name: 'App',
    ios: { bundleIdentifier: 'a.b', deploymentTarget: '27.0' },
    plugins: ['expo-router', ['expo-build-properties', PROPERTIES]],
  });
  assert.deepEqual(config.plugins, ['expo-router'], 'the input is not changed');
  assert.deepEqual(withPlatformVersions({}, VERSIONS), { ios: { deploymentTarget: '27.0' }, plugins: [['expo-build-properties', PROPERTIES]] });
  assert.equal(withPlatformVersions({}).ios.deploymentTarget, TABLE.platforms.ios.deploymentTarget, 'the shipped versions by default');
});

test('the app entry is merged in place, keeping its other options and its values above the shared ones', () => {
  const own = ['expo-build-properties', { android: { minSdkVersion: 26, targetSdkVersion: 38 }, ios: { useFrameworks: 'static' }, buildReactNativeFromSource: true }];
  const out = withPlatformVersions({ ios: { deploymentTarget: '27.1' }, plugins: [own, 'expo-router'] }, VERSIONS);
  assert.equal(out.ios.deploymentTarget, '27.1');
  assert.deepEqual(out.plugins, [
    [
      'expo-build-properties',
      {
        buildReactNativeFromSource: true,
        ios: { enableSceneSupport: true, useFrameworks: 'static' },
        android: { compileSdkVersion: 37, targetSdkVersion: 38, buildToolsVersion: '37.0.0', minSdkVersion: 26 },
      },
    ],
    'expo-router',
  ]);
  assert.deepEqual(withPlatformVersions({ plugins: ['expo-build-properties'] }, VERSIONS).plugins, [['expo-build-properties', PROPERTIES]], 'named bare, with no options');
  assert.deepEqual(withPlatformVersions({ plugins: [['expo-build-properties']] }, VERSIONS).plugins, [['expo-build-properties', PROPERTIES]], 'a tuple with no options');
});

test('every app value below a shared version is refused, naming its versions.json key', () => {
  const plugin = (options) => ({ plugins: [['expo-build-properties', options]] });
  assert.throws(() => withPlatformVersions({ ios: { deploymentTarget: '16.4' } }, VERSIONS), /^Error: ios\.deploymentTarget 16\.4 is older than 27\.0, what every app of this family is built with \(versions\.json platforms\.ios\.deploymentTarget\): raise it, or leave it out to take that version$/);
  assert.throws(() => withPlatformVersions(plugin({ ios: { deploymentTarget: '26.0' } }), VERSIONS), /expo-build-properties ios\.deploymentTarget 26\.0 is older than 27\.0/);
  assert.throws(() => withPlatformVersions(plugin({ android: { compileSdkVersion: 36 } }), VERSIONS), /expo-build-properties android\.compileSdkVersion 36 is older than 37,.*platforms\.android\.compileSdk\)/);
  assert.throws(() => withPlatformVersions(plugin({ android: { targetSdkVersion: 35 } }), VERSIONS), /android\.targetSdkVersion 35 is older than 37,.*platforms\.android\.targetSdk\)/);
  assert.throws(() => withPlatformVersions(plugin({ android: { buildToolsVersion: '36.0.0' } }), VERSIONS), /android\.buildToolsVersion 36\.0\.0 is older than 37\.0\.0,.*platforms\.android\.buildTools\)/);
});

// The type test's compiler is the one apps run: the TypeScript versions.json
// pins in .mise.toml is the `@typescript/native` alias sync-tooling writes into
// an app's devDependencies, so the fixture cannot pass on a TypeScript the apps
// do not use.
test("the TypeScript the type test runs is the @typescript/native apps run", () => {
  const appDevDependencies = JSON.parse(readFileSync(new URL('./sync/dev-dependencies/package.json', import.meta.url), 'utf8')).devDependencies;
  const pinned = TABLE.mise.find((entry) => entry.tool === 'npm:typescript')?.version;
  assert.equal(`npm:typescript@${pinned}`, appDevDependencies['@typescript/native'], 'versions.json mise npm:typescript and sync/dev-dependencies/package.json @typescript/native move together: set both to the same version');
});

// The declarations, read the way an app's tsc reads them: app.config.ts files
// typed against ExpoConfig (a copy of Expo's own types, since this repository
// installs no Expo) must compile. The cases are the guide's shape (ios spread
// from config.ios), the template's own file, a fresh ios literal without the
// spread, and a configuration with neither ios nor plugins. A constraint
// ExpoConfig's interfaces do not satisfy stops ExpoConfig from typing the object
// literal, and `runtimeVersion: { policy: 'fingerprint' }` then widens to string;
// a constraint of optional properties alone is a weak type, which refuses an ios
// literal that shares none of them.
const FIXTURE = fileURLToPath(new URL('./fixtures/platform-versions-types', import.meta.url));
const tscProject = (project) => {
  const tsc = spawnSync('tsc', ['-p', project], { cwd: FIXTURE, encoding: 'utf8' });
  assert.equal(tsc.error, undefined, `could not run tsc (${tsc.error?.message}): it is pinned in .mise.toml; run mise install, then make test-package`);
  return tsc;
};

test("every app.config.ts shape typed as ExpoConfig compiles through withPlatformVersions' declarations", () => {
  const tsc = tscProject('tsconfig.json');
  assert.equal(tsc.status, 0, `tsc refused the fixture:\n${tsc.stdout}${tsc.stderr}`);
});

test("a numeric ios.deploymentTarget is refused by withPlatformVersions' declarations", () => {
  const tsc = tscProject('tsconfig.wrong-type.json');
  assert.equal(tsc.status, 2, `tsc should fail with its diagnostics exit code, got ${tsc.status}:\n${tsc.stdout}${tsc.stderr}`);
  assert.match(tsc.stdout, /^wrong-deployment-target\.config\.ts\(6,\d+\): error TS2322: Type 'number' is not assignable to type 'string'\.\n$/);
});

// The template's file is a copy, pinned to the commit the integration tests run
// the template at, so it moves with that pin.
test('the template case is a copy of the template at the commit test/integration/consumer.json pins', () => {
  const { sha } = JSON.parse(readFileSync(new URL('../../test/integration/consumer.json', import.meta.url), 'utf8'));
  const copy = readFileSync(`${FIXTURE}/template-app.config.ts`, 'utf8');
  assert.match(copy, new RegExp(`^// A copy of blinkbitcoin/react-native-mobile-template's app\\.config\\.ts at\\n// ${sha}, `), `template-app.config.ts names a commit other than ${sha}: copy app.config.ts from the template at that commit, with test/integration/consumer-migrations/0001 applied`);
});
