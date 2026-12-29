import { type Platforms } from './platforms.mts';
/** The Expo configuration files, in the order Expo reads them. */
export declare const EXPO_CONFIGURATION_FILES: string[];
/** The preset an Expo app's configuration applies them through. */
export declare const PLATFORM_VERSIONS_PRESET = "@blinkbitcoin/app-tooling/expo/platform-versions";
/** A file to rewrite, relative to the app's root; `change` says what it raises. */
export interface PlatformEdit {
    path: string;
    text: string;
    change: string;
}
/** What the platform versions need in an app, as platformFilesPlan gives it. */
export interface PlatformPlan {
    edits: PlatformEdit[];
    manual: string[];
}
/** How the plan reads an app's files. */
export interface PlatformIo {
    exists: (file: string) => boolean;
    read: (file: string) => string | null;
    list: (dir: string) => string[];
}
/** android/build.gradle with the compile and target SDK and the build-tools raised to the shared versions. */
export declare function gradleRaised(text: string, platforms?: Platforms): string;
/** The Podfile with `platform :ios` at the shared minimum iOS or above; React Native's own floor is replaced. */
export declare function podfileRaised(text: string, platforms?: Platforms): string;
/** The Xcode project with every IPHONEOS_DEPLOYMENT_TARGET at the shared minimum iOS or above. */
export declare function pbxprojRaised(text: string, platforms?: Platforms): string;
/**
 * What the platform versions need in the app at `root`, as `{ edits, manual }`:
 * `edits` is each file to rewrite (`{ path, text, change }`, path relative to
 * the root, change what it raises); `manual` each step for a human, one line
 * each.
 */
export declare function platformFilesPlan(stack: string, root: string, io: PlatformIo, platforms?: Platforms): PlatformPlan;
