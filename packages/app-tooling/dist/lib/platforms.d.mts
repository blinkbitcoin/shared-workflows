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
export declare const PLATFORMS: Platforms;
/** Whether the dotted version `have` is `want` or newer, part by part as numbers. */
export declare function versionAtLeast(have: string | number, want: string | number): boolean;
