// What every Expo app of this family is built with and runs on, from
// versions.json `platforms`, the one place those versions are edited: the
// minimum iOS (the latest major, because the apps use what only it has), and
// the Android SDK an app compiles against and targets (the latest stable,
// because Google Play refuses an update that targets less). The Xcode and iOS
// SDK are the build machine's, which select-xcode.sh and setup/ios.sh hold to
// the same table; verify-ios and verify-android read all of it back out of a
// release build.
//
//   // app.config.ts
//   import { withPlatformVersions } from '@blinkbitcoin/app-tooling/expo/platform-versions';
//   export default ({ config }) => withPlatformVersions({ ...config, name: 'App' });
//
// The versions reach the native projects through Expo's own `ios.deploymentTarget`
// and the expo-build-properties config plugin (a dependency of the app, which
// sync-tooling installs). An app may ask for more than a version here, never
// less: a lower value is an error naming the version, not a build the stores
// refuse later.
import { PLATFORMS, versionAtLeast } from '../lib/platforms.mts';

const PLUGIN = 'expo-build-properties';

/**
 * The expo-build-properties options the platform versions set: the Android SDK, and on iOS
 * the UIKit scene lifecycle, without which an app built with the iOS 27 SDK
 * does not launch (Expo 58 has it built in, where the option does nothing).
 */
export function buildProperties(platforms = PLATFORMS) {
  return {
    ios: { enableSceneSupport: true },
    android: {
      compileSdkVersion: Number(platforms.android.compileSdk),
      targetSdkVersion: Number(platforms.android.targetSdk),
      buildToolsVersion: platforms.android.buildTools,
    },
  };
}

function refuseLower(where, have, want, key) {
  if (have !== undefined && !versionAtLeast(have, want)) {
    throw new Error(
      `${where} ${have} is older than ${want}, what every app of this family is built with (versions.json platforms.${key}): raise it, or leave it out to take that version`,
    );
  }
}

/**
 * The Expo configuration with the platform versions applied:
 * `ios.deploymentTarget` set, and the expo-build-properties entry added, or
 * merged into the app's own (whose other options it keeps). Throws on an app
 * value lower than one of them.
 */
export function withPlatformVersions(config, platforms = PLATFORMS) {
  const plugins = [...(config.plugins ?? [])];
  const index = plugins.findIndex((plugin) => (Array.isArray(plugin) ? plugin[0] : plugin) === PLUGIN);
  const own = (index === -1 ? undefined : Array.isArray(plugins[index]) ? plugins[index][1] : undefined) ?? {};
  const deploymentTarget = config.ios?.deploymentTarget ?? platforms.ios.deploymentTarget;
  refuseLower('ios.deploymentTarget', deploymentTarget, platforms.ios.deploymentTarget, 'ios.deploymentTarget');
  refuseLower(
    `${PLUGIN} ios.deploymentTarget`,
    own.ios?.deploymentTarget,
    platforms.ios.deploymentTarget,
    'ios.deploymentTarget',
  );
  refuseLower(
    `${PLUGIN} android.compileSdkVersion`,
    own.android?.compileSdkVersion,
    platforms.android.compileSdk,
    'android.compileSdk',
  );
  refuseLower(
    `${PLUGIN} android.targetSdkVersion`,
    own.android?.targetSdkVersion,
    platforms.android.targetSdk,
    'android.targetSdk',
  );
  refuseLower(
    `${PLUGIN} android.buildToolsVersion`,
    own.android?.buildToolsVersion,
    platforms.android.buildTools,
    'android.buildTools',
  );
  const shared = buildProperties(platforms);
  const merged = { ...own, ios: { ...shared.ios, ...own.ios }, android: { ...shared.android, ...own.android } };
  plugins.splice(index === -1 ? plugins.length : index, index === -1 ? 0 : 1, [PLUGIN, merged]);
  return { ...config, ios: { ...config.ios, deploymentTarget }, plugins };
}
