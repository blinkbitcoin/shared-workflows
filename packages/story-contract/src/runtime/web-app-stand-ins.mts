import path from 'node:path';
import { fileURLToPath } from 'node:url';

/*
 * Which file stands in for a module when an app is bundled for a browser: react-native becomes
 * react-native-web and each native library its stand-in (src/web-app). Nothing in the app is
 * edited. An app adds its own for the libraries this package has none for.
 */

/** This package's code for the page: TypeScript in the sources, built in a release. */
const BUILT = import.meta.url.endsWith('.mjs');
export const PAGE = fileURLToPath(new URL('../web-app/', import.meta.url));
const NOTHING = fileURLToPath(new URL('../../runtime/web-nothing.cjs', import.meta.url));
const REPORTS = fileURLToPath(new URL('../../runtime/web-reports.cjs', import.meta.url));

/** A file of the page's, by the name it has in the sources. */
export const pageFile = (name: string, built = BUILT): string =>
  path.join(PAGE, built ? name.replace(/\.tsx?$/, '.js') : name);

/**
 * Libraries that are told they run on Android, as the app itself is, so that a story sees the
 * Android app. Every other library is told the truth, because some choose their browser code by it.
 */
const TOLD_ANDROID = [
  'react-native-modal',
  // Told "web", it leaves out what its reading of the page on show depends on, and takes the
  // first page for the one on show for ever.
  'react-native-reanimated-carousel',
];

const STAND_INS: Readonly<Record<string, string>> = {
  '@react-native-async-storage/async-storage': 'phone/async-storage.ts',
  'react-native-keychain': 'phone/keychain.ts',
  'react-native-secure-key-store': 'phone/secure-key-store.ts',
  '@react-native-clipboard/clipboard': 'phone/clipboard.ts',
  'react-native-permissions': 'phone/permissions.ts',
  'react-native-config': 'phone/config.ts',
  'react-native-device-info': 'phone/device-info.ts',
  'react-native-localize': 'phone/localize.ts',
  'react-native-quick-crypto': 'phone/quick-crypto.ts',
  'react-native-fs': 'phone/fs.ts',
  'react-native-share': 'phone/share.ts',
  'react-native-inappbrowser-reborn': 'phone/in-app-browser.ts',
  'react-native-bootsplash': 'phone/bootsplash.ts',
  'react-native-fingerprint-scanner': 'phone/fingerprint.ts',
  'react-native-credentials-manager': 'phone/credentials.ts',
  'react-native-nfc-manager': 'phone/nfc.ts',
  'react-native-screenguard': 'phone/screenguard.ts',
  'react-native-haptic-feedback': 'phone/haptics.ts',
  'react-native-image-picker': 'phone/image-picker.ts',
  'react-native-cloud-storage': 'phone/cloud-storage.ts',
  'react-native-text-size-latest': 'phone/text-size.ts',
  'react-native-securerandom': 'phone/securerandom.ts',
  'rn-qr-generator': 'phone/qr-generator.ts',
  '@react-native-community/geolocation': 'phone/geolocation.ts',
  '@react-native-google-signin/google-signin': 'phone/google-signin.ts',
  '@react-native-firebase/app': 'phone/firebase-app.ts',
  '@react-native-firebase/app-check': 'phone/firebase-app-check.ts',
  '@react-native-firebase/messaging': 'phone/firebase-messaging.ts',
  '@react-native-firebase/remote-config': 'phone/firebase-remote-config.ts',
  'node-libs-react-native/globals': 'phone/globals.ts',
  'react-native-reanimated-carousel': 'drawn/carousel.tsx',
  'react-native-view-shot': 'drawn/view-shot.tsx',
  'react-native-camera-kit': 'drawn/camera.tsx',
  'react-native-maps': 'drawn/map.tsx',
  'react-native-webview': 'drawn/webview.tsx',
  'react-native-linear-gradient': 'drawn/linear-gradient.tsx',
  '@react-native-community/blur': 'drawn/blur.tsx',
  '@blinkbitcoin/story-contract/web-app/phone': 'phone/index.ts',
};

/** The library each of this package's stand-ins is for, by its file. */
export const LIBRARIES: ReadonlyMap<string, string> = new Map(
  Object.entries(STAND_INS).map(([name, file]) => [pageFile(file), name]),
);

/** Node's own modules a library asks for where it finds itself in Node, which a page is not. */
const NODE = ['fs', 'path', 'net', 'tls', 'module', 'worker_threads'];

const FILES: ReadonlyMap<string, string> = new Map([
  ...Object.entries(STAND_INS).map(([name, file]) => [name, pageFile(file)] as const),
  ...NODE.map((name) => [name, NOTHING] as const),
  ['react-native-url-polyfill/auto', NOTHING],
  ['@react-native-firebase/analytics', REPORTS],
  ['@react-native-firebase/crashlytics', REPORTS],
]);

/** React Navigation's Back, links and title as it does them on a phone, not in a browser. */
const AS_ON_A_PHONE = /^\.\/(useBackButton|useLinking|useDocumentTitle)(?:\.js)?$/;
const NAVIGATION = '/@react-navigation/native/lib/module/';

/** Files inside the libraries that draw with the browser, whoever asks for them. */
const INSIDE: readonly (readonly [name: RegExp, file: string])[] = [
  // The browser's stack draws its own header, 64 high; Android's toolbar is 56.
  [/\/getDefaultHeaderHeight\.js$/, 'drawn/header-height.ts'],
  [/^\.\.?\/views\/NativeStackView(\.js)?$/, 'drawn/native-stack.tsx'],
  [/^\.\/createReactDOMStyle\.js$/, 'drawn/style.ts'],
];

const inside = (name: string, from: string): string | null => {
  const hook = from.includes(NAVIGATION) ? AS_ON_A_PHONE.exec(name)?.[1] : undefined;
  if (hook !== undefined) return path.join(path.dirname(from), `${hook}.native.js`);
  const file = INSIDE.find(([pattern]) => pattern.test(name))?.[1];
  return file === undefined ? null : pageFile(file);
};

export const isAssetRegistry = (name: string): boolean =>
  name.startsWith('react-native/') && /AssetRegistry|asset-registry/i.test(name);

/** What React Native calls the makers of a native view, wherever they are asked for. */
const NATIVE_VIEW = /^react-native\/.*(codegenNativeComponent|requireNativeComponent)/;
const nativeView = (name: string): string | null =>
  NATIVE_VIEW.test(name) ? pageFile('phone/native-component.tsx') : null;

/**
 * Whether a module is a file of React Native's own, asked for by its path: made for a phone's
 * engine, so the page gets what fails by its name when it is read (runtime/web-worker.cjs).
 */
export const isReactNativesOwn = (name: string): boolean =>
  name.startsWith('react-native/') &&
  name !== 'react-native/package.json' &&
  !isAssetRegistry(name);

export type StandInOptions = {
  /** The app's root directory, absolute. */
  readonly rootDir: string;
  /** The app's index module, absolute, and what runs before it; none for nothing. */
  readonly index: string;
  readonly setup?: string;
  /** The app's own stand-ins: a module's name, and the file, absolute. */
  readonly standIns: Readonly<Record<string, string>>;
  /** Libraries that are told they run on Android, beside those that always are. */
  readonly toldAndroid: readonly string[];
};

type StandInFor = (name: string, from: string) => string | null;

/** The file that stands in for a module, or null to look for it as usual. */
export const standInsFor = (options: StandInOptions): StandInFor => {
  const { rootDir, index, setup = NOTHING, standIns, toldAndroid } = options;
  const files = new Map([...FILES, ...Object.entries(standIns)]);
  /** Names of this package's own: src/web-app/page/entry.tsx and runtime/web-worker.cjs. */
  const app = new Map([
    ['story-contract:strict', pageFile('page/strict.ts')],
    ['story-contract:app', index],
    ['story-contract:setup', setup],
  ]);
  const libraries = path.join(rootDir, 'node_modules/');
  const android = [...TOLD_ANDROID, ...toldAndroid].map((name) => `/node_modules/${name}/`);
  const isTheApp = (from: string) => from.startsWith(`${rootDir}/`) && !from.startsWith(libraries);

  const reactNative = (from: string): string =>
    isTheApp(from) || android.some((part) => from.includes(part))
      ? pageFile('page/react-native.app.ts')
      : pageFile('page/react-native.ts');

  /** What a stand-in gets that asks for the library it stands in for: the library. */
  const itself = (name: string): string | null => {
    if (name !== 'react-native-reanimated-carousel') return null;
    // Its built files are the work of an older worklets plugin, whose closures the animation
    // library does not read in a browser; its source is compiled by the app's plugin.
    return path.join(libraries, name, 'src/index.tsx');
  };

  return (name, from) => {
    if (name === 'react-native') return reactNative(from);
    const file = files.get(name);
    if (file === undefined) return app.get(name) ?? inside(name, from) ?? nativeView(name);
    const asksForItself = from === file || from.startsWith(PAGE);
    return asksForItself ? itself(name) : file;
  };
};
