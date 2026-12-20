/** The Expo configuration files, in the order Expo reads them. */
export declare const EXPO_CONFIGURATION_FILES: string[];
/** The preset an Expo app's configuration applies them through. */
export declare const PLATFORM_VERSIONS_PRESET = "@blinkbitcoin/app-tooling/expo/platform-versions";
/** android/build.gradle with the compile and target SDK and the build-tools raised to the shared versions. */
export declare function gradleRaised(text: any, platforms?: import("./platforms.mts").Platforms): any;
/** The Podfile with `platform :ios` at the shared minimum iOS or above; React Native's own floor is replaced. */
export declare function podfileRaised(text: any, platforms?: import("./platforms.mts").Platforms): any;
/** The Xcode project with every IPHONEOS_DEPLOYMENT_TARGET at the shared minimum iOS or above. */
export declare function pbxprojRaised(text: any, platforms?: import("./platforms.mts").Platforms): any;
/**
 * What the platform versions need in the app at `root`, as `{ edits, manual }`:
 * `edits` is each file to rewrite (`{ path, text, change }`, path relative to
 * the root, change what it raises); `manual` each step for a human, one line
 * each.
 */
export declare function platformFilesPlan(stack: any, root: any, io: any, platforms?: import("./platforms.mts").Platforms): {
    edits: any[];
    manual: string[];
};
