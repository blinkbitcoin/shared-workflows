export interface Platforms {
    ios: {
        runner: string;
        xcode: string;
        sdk: string;
        deploymentTarget: string;
    };
    android: {
        compileSdk: string;
        targetSdk: string;
        compileSdkPlatform: string;
        buildTools: string;
        emulatorApiLevel: string;
    };
}
export interface BuildProperties {
    ios: {
        enableSceneSupport: boolean;
    } & Record<string, unknown>;
    android: {
        compileSdkVersion: number;
        targetSdkVersion: number;
        buildToolsVersion: string;
    } & Record<string, unknown>;
    [option: string]: unknown;
}
/**
 * What withPlatformVersions reads of an Expo configuration: `ios.deploymentTarget`
 * and `plugins`. Optional properties and no index signature, so Expo's own
 * `ExpoConfig`, whose `ios` is an interface, satisfies it; a `Record<string, unknown>`
 * here would refuse it, and `ExpoConfig` would then no longer type the app's object
 * literal (`runtimeVersion: { policy: 'fingerprint' }` widening to string).
 * `ios` is intersected with `object`, and so is the helper's constraint, because a
 * type of optional properties alone is a weak type: TypeScript refuses an object
 * that shares none of its properties, such as an `ios` literal with a
 * `bundleIdentifier` and no `deploymentTarget`, or a configuration with neither
 * `ios` nor `plugins`. A `deploymentTarget` of any type but string is still refused.
 */
export interface PlatformVersionsConfig {
    ios?: object & {
        deploymentTarget?: string;
    };
    plugins?: unknown[];
}
/**
 * The expo-build-properties options the platform versions set: the Android SDK, and on iOS
 * the UIKit scene lifecycle, without which an app built with the iOS 27 SDK
 * does not launch (Expo 58 has it built in, where the option does nothing).
 */
export declare function buildProperties(platforms?: Platforms): BuildProperties;
/**
 * The Expo configuration with the platform versions applied:
 * `ios.deploymentTarget` set, and the expo-build-properties entry added, or
 * merged into the app's own (whose other options it keeps). Throws on an app
 * value lower than one of them.
 */
export declare function withPlatformVersions<T extends object & PlatformVersionsConfig>(config: T, platforms?: Platforms): T;
