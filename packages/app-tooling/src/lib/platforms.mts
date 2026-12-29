// The platform versions every app of this family is built with and runs on:
// versions.json `platforms`, the one place they are edited, and the comparison
// every reader of them uses. The Expo preset (expo/platform-versions.mjs)
// applies them to an app's configuration; sync-tooling writes them into a bare
// app's native projects (sync-platform-files.mjs).
import { readFileSync } from 'node:fs';

/** What every iOS app is built with and runs on (versions.json `platforms.ios`). */
export interface IosPlatform {
  /** The GitHub-hosted runner label whose image has that Xcode. */
  runner: string;
  /** The Xcode every iOS build and E2E run selects. */
  xcode: string;
  /** The iOS SDK an app builds against. */
  sdk: string;
  /** The lowest iOS an app supports. */
  deploymentTarget: string;
}

/** What every Android app is built with and runs on (versions.json `platforms.android`). */
export interface AndroidPlatform {
  compileSdk: string;
  targetSdk: string;
  /** The SDK platform package for compileSdk, as Google names it (`37.0`). */
  compileSdkPlatform: string;
  buildTools: string;
  /** The API level of the CI and laptop emulators' system image. */
  emulatorApiLevel: string;
}

/** versions.json `platforms`, every value a string so a shell line can carry it. */
export interface Platforms {
  ios: IosPlatform;
  android: AndroidPlatform;
}

/** versions.json `platforms`, as shipped in this package. */
export const PLATFORMS: Platforms = JSON.parse(
  readFileSync(new URL('../../versions.json', import.meta.url), 'utf8'),
).platforms;

/** Whether the dotted version `have` is `want` or newer, part by part as numbers. */
export function versionAtLeast(have: string | number, want: string | number): boolean {
  const a = String(have).split('.').map(Number);
  const b = String(want).split('.').map(Number);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const difference = (a[i] ?? 0) - (b[i] ?? 0);
    if (difference !== 0) return difference > 0;
  }
  return true;
}
