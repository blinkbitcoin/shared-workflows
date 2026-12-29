/*
 * What the web build of an app is told about it: from the app's own settings
 * (src/runtime/web-app.mts) through the page's HTML to the code in the page (src/web-app).
 */

export type PageSettings = {
  /** The name the app registers its root component under (`AppRegistry.registerComponent`). */
  readonly name: string;
  /** What the app says its version and build number are. */
  readonly version: string;
  readonly build: string;
  /** React Native's version, as the app has it: `0.88.2`. */
  readonly reactNative: string;
  /** The port the app is told its bundle came from, for an app that finds its backend by it. */
  readonly metroPort: number;
  /**
   * Hosts the page's own server answers for: the start of an address the app asks, and the
   * path that takes its place. A host that is not listed stays out of reach.
   */
  readonly hosts: Readonly<Record<string, string>>;
  /** What react-native-config holds. */
  readonly env: Readonly<Record<string, string>>;
  /** What the Firebase console sets over the app's own defaults, in Remote Config. */
  readonly remoteConfig: Readonly<Record<string, string>>;
};

/** Where the page finds its settings: `globalThis.storyPage`. */
export const PAGE_SETTINGS = 'storyPage';
