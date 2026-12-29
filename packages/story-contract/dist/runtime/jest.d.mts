import type { Config } from 'jest';
export type StoryJestOptions = {
    /** The app's root directory, absolute. */
    readonly rootDir: string;
    /** Where the generated story tests are, from the root. */
    readonly stories: string;
    /** The app's own setup files for stories, loaded after the phone's: its own stand-ins. */
    readonly setupFiles?: readonly string[];
    /** Packages under node_modules to compile, beside those the app's own tests compile. */
    readonly alsoTransform?: readonly string[];
    /** The app's Babel configuration, when it is not the one at its root. */
    readonly babelConfig?: string;
};
export declare const storyJestConfig: (base: Config, options: StoryJestOptions) => Config;
