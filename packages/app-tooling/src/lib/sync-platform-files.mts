// The platform versions (versions.json `platforms`) in an app's own files, for
// sync-tooling and the doctor: what to rewrite, and what only a human can do.
//
// A bare app keeps its native projects in git, so the versions are written there:
// android/build.gradle's compileSdkVersion, targetSdkVersion and
// buildToolsVersion, the Podfile's `platform :ios` and the Xcode project's
// IPHONEOS_DEPLOYMENT_TARGET, each only raised, never lowered. An Expo app
// generates them, so its app.config has to apply them itself, through the
// expo/platform-versions preset; sync-tooling cannot safely rewrite a program, so a
// configuration that does not is a step for a human. So is a bare app without
// the UIKit scene lifecycle (UIApplicationSceneManifest in its Info.plist),
// without which an app built with the iOS 27 SDK does not launch: that move is
// native code. The app's Info.plist is the one its Xcode project names in
// INFOPLIST_FILE: a local build leaves another under ios/build, and an app
// extension's (NSExtension) never has a scene manifest, nor has a test bundle's
// (its build settings set TEST_HOST, BUNDLE_LOADER or TEST_TARGET_NAME, or its
// plist spells out a package type other than APPL). One it cannot read
// (another build setting in the path, or no file there) is named as unchecked.
import path from 'node:path';
import { PLATFORMS, type Platforms, versionAtLeast } from './platforms.mts';

/** Build settings only a test bundle has: a unit test's host and loader, a UI test's target. */
const TEST_BUNDLE = /\b(?:TEST_HOST|BUNDLE_LOADER|TEST_TARGET_NAME) = /;
/** A package type spelled out as something other than an app (BNDL, XPC!); a $(...) setting decides nothing. */
const NOT_AN_APP = /<key>CFBundlePackageType<\/key>\s*<string>(?!APPL<|\$)[^<]*<\/string>/;

/** The Expo configuration files, in the order Expo reads them. */
export const EXPO_CONFIGURATION_FILES = [
  'app.config.ts',
  'app.config.js',
  'app.config.cjs',
  'app.config.mjs',
  'app.json',
];
/** The preset an Expo app's configuration applies them through. */
export const PLATFORM_VERSIONS_PRESET = '@blinkbitcoin/app-tooling/expo/platform-versions';

/** A file to rewrite, relative to the app's root; `change` says what it raises. */
export interface PlatformEdit {
  path: string;
  text: string;
  change: string;
}

/** What the platform versions need in an app, as platformFilesPlan gives it. */
export interface PlatformPlan {
  edits: PlatformEdit[];
  manual: string[];
}

/** How the plan reads an app's files. */
export interface PlatformIo {
  exists: (file: string) => boolean;
  read: (file: string) => string | null;
  list: (dir: string) => string[];
}

const raise = (have: string, want: string) => (versionAtLeast(have, want) ? have : want);

/** android/build.gradle with the compile and target SDK and the build-tools raised to the shared versions. */
export function gradleRaised(text: string, platforms: Platforms = PLATFORMS): string {
  return text
    .replace(
      /(\bcompileSdkVersion\s*=\s*)(\d+)/g,
      (_all, key: string, have: string) => key + raise(have, platforms.android.compileSdk),
    )
    .replace(
      /(\btargetSdkVersion\s*=\s*)(\d+)/g,
      (_all, key: string, have: string) => key + raise(have, platforms.android.targetSdk),
    )
    .replace(
      /(\bbuildToolsVersion\s*=\s*["'])([\d.]+)(["'])/g,
      (_all, key: string, have: string, quote: string) => key + raise(have, platforms.android.buildTools) + quote,
    );
}

/** The Podfile with `platform :ios` at the shared minimum iOS or above; React Native's own floor is replaced. */
export function podfileRaised(text: string, platforms: Platforms = PLATFORMS): string {
  const want = platforms.ios.deploymentTarget;
  return text.replace(/^([ \t]*platform[ \t]+:ios[ \t]*,[ \t]*)(.+?)[ \t]*$/m, (all, key: string, have: string) => {
    const version = /^['"]([\d.]+)['"]$/.exec(have)?.[1];
    return version !== undefined && versionAtLeast(version, want) ? all : `${key}'${want}'`;
  });
}

/** The Xcode project with every IPHONEOS_DEPLOYMENT_TARGET at the shared minimum iOS or above. */
export function pbxprojRaised(text: string, platforms: Platforms = PLATFORMS): string {
  return text.replace(
    /(IPHONEOS_DEPLOYMENT_TARGET = )([\d.]+);/g,
    (_all, key: string, have: string) => `${key}${raise(have, platforms.ios.deploymentTarget)};`,
  );
}

/**
 * What the platform versions need in the app at `root`, as `{ edits, manual }`:
 * `edits` is each file to rewrite (`{ path, text, change }`, path relative to
 * the root, change what it raises); `manual` each step for a human, one line
 * each.
 */
export function platformFilesPlan(
  stack: string,
  root: string,
  io: PlatformIo,
  platforms: Platforms = PLATFORMS,
): PlatformPlan {
  const at = (...parts: string[]) => path.join(root, ...parts);
  if (stack === 'expo') {
    const config = EXPO_CONFIGURATION_FILES.find((name) => io.exists(at(name)));
    if (config === undefined || String(io.read(at(config))).includes(PLATFORM_VERSIONS_PRESET))
      return { edits: [], manual: [] };
    return {
      edits: [],
      manual: [
        `${config} does not apply the platform versions: export the configuration through withPlatformVersions from ${PLATFORM_VERSIONS_PRESET}${config === 'app.json' ? ' (an app.config.ts that reads app.json and wraps it)' : ''}; see "Platform versions" in the consumer guide`,
      ],
    };
  }
  const edits: PlatformEdit[] = [];
  const rewrite = (file: string, raised: (text: string, platforms: Platforms) => string, change: string) => {
    const text = io.read(at(file));
    if (text === null) return;
    const want = raised(text, platforms);
    if (want !== text) edits.push({ path: file, text: want, change });
  };
  for (const gradle of ['android/build.gradle', 'android/build.gradle.kts']) {
    rewrite(
      gradle,
      gradleRaised,
      `the Android SDK to ${platforms.android.compileSdk} (compile and target) and build-tools ${platforms.android.buildTools}`,
    );
  }
  rewrite('ios/Podfile', podfileRaised, `platform :ios to ${platforms.ios.deploymentTarget}`);
  const manual: string[] = [];
  const plists = new Set<string>();
  for (const entry of io.list(at('ios')).filter((name) => name.endsWith('.xcodeproj'))) {
    const project = `ios/${entry}/project.pbxproj`;
    rewrite(project, pbxprojRaised, `IPHONEOS_DEPLOYMENT_TARGET to ${platforms.ios.deploymentTarget}`);
    // Each target configuration's build settings, read up to the line that
    // closes them: a test bundle's names its plist beside the settings that
    // make it one.
    for (const settings of String(io.read(at(project)))
      .split('buildSettings = {')
      .map((chunk) => chunk.split(/\n\s*\};/)[0] as string)
      .filter((chunk) => !TEST_BUNDLE.test(chunk))) {
      for (const [, name] of settings.matchAll(/INFOPLIST_FILE = "?([^";\n]+)"?;/g)) {
        plists.add(
          `ios/${(name as string).replace(/^\$(?:\(SRCROOT\)|\{SRCROOT\}|\(PROJECT_DIR\)|\{PROJECT_DIR\})\//, '')}`,
        );
      }
    }
  }
  for (const file of plists) {
    const plist = io.read(at(file));
    if (plist === null) {
      manual.push(
        `${file}, which the Xcode project names in INFOPLIST_FILE, could not be read, so whether it declares UIApplicationSceneManifest was not checked: an app built with the iOS ${platforms.ios.sdk} SDK does not launch without the UIKit scene lifecycle`,
      );
      continue;
    }
    if (plist.includes('NSExtension') || plist.includes('UIApplicationSceneManifest') || NOT_AN_APP.test(plist))
      continue;
    manual.push(
      `${file} has no UIApplicationSceneManifest: an app built with the iOS ${platforms.ios.sdk} SDK does not launch without the UIKit scene lifecycle. Move the React Native entry point from the AppDelegate to a SceneDelegate and declare it there (React Native 0.88 supports one scene)`,
    );
  }
  return { edits, manual };
}
