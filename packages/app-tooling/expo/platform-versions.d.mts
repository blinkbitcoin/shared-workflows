export interface Platforms {
  ios: { runner: string; xcode: string; sdk: string; deploymentTarget: string };
  android: { compileSdk: string; targetSdk: string; compileSdkPlatform: string; buildTools: string; emulatorApiLevel: string };
}

export interface BuildProperties {
  ios: { enableSceneSupport: boolean } & Record<string, unknown>;
  android: { compileSdkVersion: number; targetSdkVersion: number; buildToolsVersion: string } & Record<string, unknown>;
  [option: string]: unknown;
}

/** The expo-build-properties options the platform versions set. */
export function buildProperties(platforms?: Platforms): BuildProperties;
/**
 * What withPlatformVersions reads of an Expo configuration: `ios.deploymentTarget`
 * and `plugins`. Optional properties and no index signature, so Expo's own
 * `ExpoConfig`, whose `ios` is an interface, satisfies it; a `Record<string, unknown>`
 * here would refuse it, and `ExpoConfig` would then no longer type the app's object
 * literal (`runtimeVersion: { policy: 'fingerprint' }` widening to string).
 */
export interface PlatformVersionsConfig {
  ios?: { deploymentTarget?: string };
  plugins?: unknown[];
}

/** The Expo configuration with the platform versions applied; throws on an app value lower than one of them. */
export function withPlatformVersions<T extends PlatformVersionsConfig>(config: T, platforms?: Platforms): T;
