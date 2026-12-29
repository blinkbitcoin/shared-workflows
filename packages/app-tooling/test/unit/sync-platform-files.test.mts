// lib/sync-platform-files.mts: the platform versions in an app's own files. Covered:
// each rewrite (Gradle, Podfile, Xcode project) raising what is lower and
// leaving what is at or above the shared version; the plan for an Expo app (no
// configuration, one through the preset, one not, app.json alone) and for a
// bare one (every file rewritten, nothing to do, the scene manifest missing,
// no ios directory at all), and which Info.plist is the app's: only those the
// Xcode project names in INFOPLIST_FILE, never build output or an extension's.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { defaultIo } from '../../src/bin/check-contract.mts';
import {
  EXPO_CONFIGURATION_FILES,
  gradleRaised,
  PLATFORM_VERSIONS_PRESET,
  pbxprojRaised,
  platformFilesPlan,
  podfileRaised,
} from '../../src/lib/sync-platform-files.mts';

const VERSIONS = {
  ios: { runner: 'xcode-27', xcode: '27.2', sdk: '27.2', deploymentTarget: '27.0' },
  android: {
    compileSdk: '37',
    targetSdk: '37',
    compileSdkPlatform: '37.0',
    buildTools: '37.0.0',
    emulatorApiLevel: '37.0',
  },
};
const scratch = mkdtempSync(path.join(tmpdir(), 'platform-files-'));
after(() => rmSync(scratch, { recursive: true, force: true }));
let count = 0;
function app(files: Record<string, string>) {
  const root = path.join(scratch, String(count++));
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  }
  mkdirSync(root, { recursive: true });
  return root;
}

const GRADLE =
  'buildscript {\n  ext {\n    buildToolsVersion = "36.0.0"\n    minSdkVersion = 26\n    compileSdkVersion = 36\n    targetSdkVersion = 35\n  }\n}\n';
const SCENE = '<dict><key>UIApplicationSceneManifest</key><dict/></dict>';

test("Gradle: the compile and target SDK and the build-tools are raised, minSdk is the app's", () => {
  assert.equal(
    gradleRaised(GRADLE, VERSIONS),
    'buildscript {\n  ext {\n    buildToolsVersion = "37.0.0"\n    minSdkVersion = 26\n    compileSdkVersion = 37\n    targetSdkVersion = 37\n  }\n}\n',
  );
  const above = "compileSdkVersion = 38\ntargetSdkVersion = 38\nbuildToolsVersion = '38.0.1'\n";
  assert.equal(gradleRaised(above, VERSIONS), above, 'never lowered');
});

test("Podfile: React Native's floor and an older version become the shared one; one at or above it stays", () => {
  assert.equal(
    podfileRaised("require 'x'\nplatform :ios, min_ios_version_supported\n", VERSIONS),
    "require 'x'\nplatform :ios, '27.0'\n",
  );
  assert.equal(podfileRaised('platform :ios, "16.0"\n', VERSIONS), "platform :ios, '27.0'\n");
  assert.equal(podfileRaised("  platform :ios, '27.1'\n", VERSIONS), "  platform :ios, '27.1'\n");
  assert.equal(podfileRaised('# no platform line\n', VERSIONS), '# no platform line\n');
});

test('Xcode project: every deployment target below the shared minimum is raised', () => {
  const text = 'IPHONEOS_DEPLOYMENT_TARGET = 16.0;\nIPHONEOS_DEPLOYMENT_TARGET = 27.2;\n';
  assert.equal(
    pbxprojRaised(text, VERSIONS),
    'IPHONEOS_DEPLOYMENT_TARGET = 27.0;\nIPHONEOS_DEPLOYMENT_TARGET = 27.2;\n',
  );
});

test('an Expo app applies the platform versions in its configuration, or is told how', () => {
  assert.deepEqual(
    platformFilesPlan('expo', app({}), defaultIo, VERSIONS),
    { edits: [], manual: [] },
    'no configuration: the contract names that',
  );
  assert.deepEqual(
    platformFilesPlan(
      'expo',
      app({ 'app.config.ts': `import { withPlatformVersions } from '${PLATFORM_VERSIONS_PRESET}';\n` }),
      defaultIo,
      VERSIONS,
    ),
    { edits: [], manual: [] },
  );
  const own = platformFilesPlan(
    'expo',
    app({ 'app.config.ts': 'export default {};\n', 'app.json': '{}' }),
    defaultIo,
    VERSIONS,
  );
  assert.deepEqual(own.manual, [
    `app.config.ts does not apply the platform versions: export the configuration through withPlatformVersions from ${PLATFORM_VERSIONS_PRESET}; see "Platform versions" in the consumer guide`,
  ]);
  const json = platformFilesPlan('expo', app({ 'app.json': '{}' }), defaultIo, VERSIONS);
  assert.match(
    json.manual[0] as string,
    /^app\.json does not apply the platform versions: .* \(an app\.config\.ts that reads app\.json and wraps it\);/,
  );
  assert.equal(EXPO_CONFIGURATION_FILES[0], 'app.config.ts');
});

test('a bare app has its native files raised, and the scene lifecycle named when it is missing', () => {
  const root = app({
    'android/build.gradle': GRADLE,
    'ios/Podfile': 'platform :ios, min_ios_version_supported\n',
    'ios/App.xcodeproj/project.pbxproj': 'IPHONEOS_DEPLOYMENT_TARGET = 16.0;\nINFOPLIST_FILE = App/Info.plist;\n',
    'ios/App/Info.plist': '<dict/>',
    'ios/Pods/README': 'not a target',
  });
  const { edits, manual } = platformFilesPlan('bare', root, defaultIo, VERSIONS);
  assert.deepEqual(
    edits.map(({ path: file, change }) => [file, change]),
    [
      ['android/build.gradle', 'the Android SDK to 37 (compile and target) and build-tools 37.0.0'],
      ['ios/Podfile', 'platform :ios to 27.0'],
      ['ios/App.xcodeproj/project.pbxproj', 'IPHONEOS_DEPLOYMENT_TARGET to 27.0'],
    ],
  );
  assert.equal(edits[2]?.text, 'IPHONEOS_DEPLOYMENT_TARGET = 27.0;\nINFOPLIST_FILE = App/Info.plist;\n');
  assert.equal(manual.length, 1);
  assert.match(
    manual[0] as string,
    /^ios\/App\/Info\.plist has no UIApplicationSceneManifest: an app built with the iOS 27\.2 SDK does not launch/,
  );
});

test('a bare app already at the platform versions, with its scene manifest, has nothing to do; one with no native files neither', () => {
  const root = app({
    'android/build.gradle.kts': 'compileSdkVersion = 37\ntargetSdkVersion = 37\nbuildToolsVersion = "37.0.0"\n',
    'ios/Podfile': "platform :ios, '27.0'\n",
    'ios/App.xcodeproj/project.pbxproj': 'IPHONEOS_DEPLOYMENT_TARGET = 27.0;\nINFOPLIST_FILE = App/Info.plist;\n',
    'ios/App/Info.plist': SCENE,
  });
  assert.deepEqual(platformFilesPlan('bare', root, defaultIo, VERSIONS), { edits: [], manual: [] });
  assert.deepEqual(
    platformFilesPlan('bare', app({}), defaultIo),
    { edits: [], manual: [] },
    'the shipped versions by default',
  );
});

// A local Debug build leaves ios/build/Info.plist (no scene manifest) beside the
// app's own, and the doctor once failed on it. Only the plists the project's
// targets name count: $(SRCROOT)/, ${SRCROOT}/, $(PROJECT_DIR)/ or quoted, the
// same file named by Debug and Release once; an app extension's never has a
// scene manifest and is no app. A name this cannot read (another build
// setting, or no file behind it) is said, never passed over: the old listing
// would have checked it.
test("a bare app's Info.plist is the one its Xcode project names, never build output or an extension's", () => {
  const pbxproj = [
    'IPHONEOS_DEPLOYMENT_TARGET = 27.0;',
    'INFOPLIST_FILE = App/Info.plist;',
    'INFOPLIST_FILE = "$(SRCROOT)/App/Info.plist";',
    'INFOPLIST_FILE = "${SRCROOT}/App/Info.plist";',
    'INFOPLIST_FILE = "$(PROJECT_DIR)/App/Info.plist";',
    'INFOPLIST_FILE = "${PROJECT_DIR}/App/Info.plist";',
    'INFOPLIST_FILE = Widget/Info.plist;',
    '',
  ].join('\n');
  const root = app({
    'ios/App.xcodeproj/project.pbxproj': pbxproj,
    'ios/App/Info.plist': SCENE,
    'ios/Widget/Info.plist': '<dict><key>NSExtension</key><dict/></dict>',
    'ios/build/Info.plist': '<dict/>',
  });
  assert.deepEqual(platformFilesPlan('bare', root, defaultIo, VERSIONS), { edits: [], manual: [] });
  const unread = app({
    'ios/App.xcodeproj/project.pbxproj':
      'INFOPLIST_FILE = "$(TARGET_NAME)/Info.plist";\nINFOPLIST_FILE = Gone/Info.plist;\n',
  });
  assert.deepEqual(platformFilesPlan('bare', unread, defaultIo, VERSIONS).manual, [
    'ios/$(TARGET_NAME)/Info.plist, which the Xcode project names in INFOPLIST_FILE, could not be read, so whether it declares UIApplicationSceneManifest was not checked: an app built with the iOS 27.2 SDK does not launch without the UIKit scene lifecycle',
    'ios/Gone/Info.plist, which the Xcode project names in INFOPLIST_FILE, could not be read, so whether it declares UIApplicationSceneManifest was not checked: an app built with the iOS 27.2 SDK does not launch without the UIKit scene lifecycle',
  ]);
  const missing = app({ 'ios/App.xcodeproj/project.pbxproj': pbxproj, 'ios/App/Info.plist': '<dict/>' });
  assert.deepEqual(
    platformFilesPlan('bare', missing, defaultIo, VERSIONS).manual.map((line) => line.split(':')[0]),
    [
      'ios/App/Info.plist has no UIApplicationSceneManifest',
      'ios/Widget/Info.plist, which the Xcode project names in INFOPLIST_FILE, could not be read, so whether it declares UIApplicationSceneManifest was not checked',
    ],
    'named in four forms, said once; the extension named with no file behind it is said too',
  );
});

// A test target's Info.plist has no scene manifest and needs none: it is a
// bundle, not an app. Its build settings say so (a unit test bundle has
// TEST_HOST and BUNDLE_LOADER, a UI test bundle TEST_TARGET_NAME), and a
// plist that spells its package type out says so too. The app's own block, in
// the same file, is still read; $(PRODUCT_BUNDLE_PACKAGE_TYPE), which current
// Xcode templates write for apps and tests alike, decides nothing.
test("a test target's Info.plist is not an app's, by its build settings or its package type", () => {
  const block = (settings: string[]) =>
    `\t\tbuildSettings = {\n${settings.map((line) => `\t\t\t\t${line}\n`).join('')}\t\t\t};\n`;
  const pbxproj = [
    block(['INFOPLIST_FILE = App/Info.plist;', 'PRODUCT_NAME = App;']),
    block([
      'BUNDLE_LOADER = "$(TEST_HOST)";',
      'INFOPLIST_FILE = AppTests/Info.plist;',
      'TEST_HOST = "$(BUILT_PRODUCTS_DIR)/App.app/App";',
    ]),
    block(['INFOPLIST_FILE = AppUITests/Info.plist;', 'TEST_TARGET_NAME = App;']),
    block(['INFOPLIST_FILE = Bundle/Info.plist;']),
  ].join('');
  const plist = (type: string) => `<dict><key>CFBundlePackageType</key><string>${type}</string></dict>`;
  const root = app({
    'ios/App.xcodeproj/project.pbxproj': pbxproj,
    'ios/App/Info.plist': plist('$(PRODUCT_BUNDLE_PACKAGE_TYPE)'),
    'ios/AppTests/Info.plist': plist('$(PRODUCT_BUNDLE_PACKAGE_TYPE)'),
    'ios/AppUITests/Info.plist': plist('$(PRODUCT_BUNDLE_PACKAGE_TYPE)'),
    'ios/Bundle/Info.plist': plist('BNDL'),
  });
  assert.deepEqual(
    platformFilesPlan('bare', root, defaultIo, VERSIONS).manual.map((line) => line.split(':')[0]),
    ['ios/App/Info.plist has no UIApplicationSceneManifest'],
  );
});
