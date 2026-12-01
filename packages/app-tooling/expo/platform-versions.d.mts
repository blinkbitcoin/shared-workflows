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
/** The Expo configuration with the platform versions applied; throws on an app value lower than one of them. */
export function withPlatformVersions<T extends { ios?: Record<string, unknown>; plugins?: unknown[] }>(config: T, platforms?: Platforms): T;
