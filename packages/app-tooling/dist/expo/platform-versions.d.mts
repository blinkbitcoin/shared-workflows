/**
 * The expo-build-properties options the platform versions set: the Android SDK, and on iOS
 * the UIKit scene lifecycle, without which an app built with the iOS 27 SDK
 * does not launch (Expo 58 has it built in, where the option does nothing).
 */
export declare function buildProperties(platforms?: import("../lib/platforms.mts").Platforms): {
    ios: {
        enableSceneSupport: boolean;
    };
    android: {
        compileSdkVersion: number;
        targetSdkVersion: number;
        buildToolsVersion: string;
    };
};
/**
 * The Expo configuration with the platform versions applied:
 * `ios.deploymentTarget` set, and the expo-build-properties entry added, or
 * merged into the app's own (whose other options it keeps). Throws on an app
 * value lower than one of them.
 */
export declare function withPlatformVersions(config: any, platforms?: import("../lib/platforms.mts").Platforms): any;
