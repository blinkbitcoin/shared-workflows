import { installed } from './installed';

/**
 * What the app gets in place of each native library: the virtual phone's version of it. Each
 * is made again on every app start, and reads the same phone.
 *
 * An app has some of these libraries and not others, so one that is not installed is left
 * out. An app's own stand-ins, for a library not named here, go in a setup file of its own.
 */
type Make = () => unknown;

const storage = () => jest.requireActual('./storage');
const system = () => jest.requireActual('./system');
const sdk = () => jest.requireActual('./sdk');
const views = () => jest.requireActual('./views');
const asDefault = (value: unknown) => ({ __esModule: true, default: value });
const presetView = (name: string) =>
  asDefault(views().laidOut(`@react-native/jest-preset/jest/mocks/${name}`));

/** React Native's own parts, which every app has. */
const REACT_NATIVE: Record<string, Make> = {
  'react-native/Libraries/Linking/Linking': () => asDefault(system().linking),
  'react-native/Libraries/AppState/AppState': () => asDefault(system().appState),
  'react-native/Libraries/Alert/Alert': () => asDefault(system().alert),
  'react-native/Libraries/Share/Share': () => asDefault(system().share),
  'react-native/Libraries/PermissionsAndroid/PermissionsAndroid': () =>
    asDefault(system().permissionsAndroid),
  // The size of the screen, which React Native asks the phone for once, as the app starts.
  'react-native/src/private/specs_DEPRECATED/modules/NativeDeviceInfo': () =>
    asDefault(jest.requireActual('./screen').deviceInfo),
  // An animation the phone runs in native code moves the view and never tells the element
  // tree, which would keep what faded in transparent for ever. Here every animation runs in
  // JavaScript, React Native's own other driver: the same values over the same time, where a
  // story can see what has faded or slid away.
  'react-native/src/private/animated/NativeAnimatedHelper': () => {
    const helper = jest.requireActual('react-native/src/private/animated/NativeAnimatedHelper');
    helper.default.shouldUseNativeDriver = () => false;
    return helper;
  },
  // Native modules a library reaches by name (NativeModules.X), beside React Native's own.
  'react-native/Libraries/BatchedBridge/NativeModules': () => {
    const modules = jest.requireActual('@react-native/jest-preset/jest/mocks/NativeModules');
    Object.assign(modules.default, sdk().nativeModules());
    return modules;
  },
  // What the phone's own views do that React Native's Jest stand-ins leave out: a view is laid
  // out and can be measured, a text field takes the keyboard and gives it up, and a modal's
  // window says when it is up.
  'react-native/Libraries/Components/View/View': () => presetView('View'),
  'react-native/Libraries/Text/Text': () => presetView('Text'),
  'react-native/Libraries/Components/ScrollView/ScrollView': () => presetView('ScrollView'),
  'react-native/Libraries/Components/TextInput/TextInput': () => asDefault(views().textField()),
  'react-native/Libraries/Modal/Modal': () => asDefault(views().modal()),
  // A stack of screens is a native view that shows its last screen and tells each screen when
  // it has come into view or left it.
  'react-native/Libraries/ReactNative/requireNativeComponent': () =>
    asDefault(jest.requireActual('./screens').requireNativeComponent()),
};

/** Storage, keychain, links, permissions and files: what the phone keeps. */
const STATEFUL: Record<string, Make> = {
  '@react-native-async-storage/async-storage': () => storage().asyncStorage,
  'react-native-keychain': () => storage().keychain,
  'react-native-secure-key-store': () => storage().secureKeyStore,
  '@react-native-clipboard/clipboard': () => storage().clipboard,
  'react-native-permissions': () => system().permissions,
  'react-native-share': () => system().shareLibrary,
  'react-native-fs': () => {
    const files = jest.requireActual('./files').fileSystem;
    return {
      ...asDefault(files),
      DocumentDirectoryPath: files.DocumentDirectoryPath,
      CachesDirectoryPath: files.CachesDirectoryPath,
      TemporaryDirectoryPath: files.TemporaryDirectoryPath,
    };
  },
};

/** Phone features and vendor libraries. */
const FEATURES: Record<string, Make> = {
  'react-native-bootsplash': () => sdk().bootsplash,
  'react-native-inappbrowser-reborn': () => sdk().inAppBrowser,
  'react-native-fingerprint-scanner': () => sdk().fingerprint,
  'react-native-credentials-manager': () => sdk().credentialsManager,
  '@react-native-community/geolocation': () => sdk().geolocation,
  'react-native-image-picker': () => sdk().imagePicker,
  'react-native-camera-kit': () => views().cameraKit,
  'react-native-quick-crypto': () => sdk().quickCrypto(),
  '@react-native-firebase/app': () => sdk().firebaseApp,
  '@react-native-firebase/app-check': () => sdk().firebaseAppCheck,
  '@react-native-firebase/analytics': () => sdk().sink('getAnalytics'),
  '@react-native-firebase/crashlytics': () => sdk().crashReporting(),
  '@react-native-firebase/remote-config': () =>
    jest.requireActual('./remote-config').remoteConfig(),
};

/** Libraries that only draw. */
const DRAWING: Record<string, Make> = {
  // An animated style moves every view it is on, as on a phone.
  'react-native-reanimated': () => views().animations(),
  // The gradient is the library's default export and its named one, and an app imports either.
  'react-native-linear-gradient': () => {
    const LinearGradient = views().plainView('LinearGradient');
    return { ...asDefault(LinearGradient), LinearGradient };
  },
  'react-native-safe-area-context': () =>
    jest.requireActual('react-native-safe-area-context/jest/mock').default,
  '@react-native-community/blur': () => views().everyExportAView('blur'),
  'react-native-fast-confetti': () => views().everyExportAView('confetti'),
  'react-native-skia': () => views().everyExportAView('skia'),
  'react-native-webview': () => views().everyExportAView('webview'),
  'react-native-maps': () => views().maps(),
  'victory-native': () => views().chart,
};

export const LIBRARIES: Readonly<Record<string, Make>> = {
  ...REACT_NATIVE,
  ...STATEFUL,
  ...FEATURES,
  ...DRAWING,
};

/** Puts the phone behind each of these libraries the app has, and says which those are. */
export const standIn = (libraries: Readonly<Record<string, Make>> = LIBRARIES): string[] => {
  const names = Object.keys(libraries).filter(installed);
  for (const name of names) jest.doMock(name, libraries[name] as Make);
  return names;
};
