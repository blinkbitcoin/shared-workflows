/**
 * Directories under fastlane/metadata/ios that are not locales: deliver keeps
 * the review contact, the trade representative and the defaults beside them.
 */
export declare const NOT_LOCALES: string[];
/**
 * A release-please body with one change of each kind the notes render: what
 * the suite asks the generator for notes about.
 */
export declare const RELEASE_BODY = "## [1.1.0](https://github.com/acme/app/compare/v1.0.0...v1.1.0) (2026-10-01)\n\n### Features\n\n* **app:** add a dark theme ([#12](https://github.com/acme/app/issues/12)) ([abc1234](https://github.com/acme/app/commit/abc1234))\n\n### Bug Fixes\n\n* **app:** keep the draft when the connection drops ([#13](https://github.com/acme/app/issues/13)) ([def5678](https://github.com/acme/app/commit/def5678))\n";
/**
 * The environment the generator runs with in the suite: the caller's, less
 * every setting that would choose a provider, a model or the locales for it.
 */
export declare function generatorEnvironment(env: NodeJS.ProcessEnv, overrides?: NodeJS.ProcessEnv): NodeJS.ProcessEnv;
/** What is wrong with the app's store-notes.prompt.md text, or '' when nothing is. */
export declare function promptProblem(text: string): string;
/** What is read of a directory entry. */
export interface DirectoryEntry {
    name: string;
    isDirectory(): boolean;
}
/**
 * The directories under `dir` (the app's fastlane/metadata/ios) that look like
 * a listing locale to a person but that the generator does not take as one, so
 * that locale would ship without notes. `[]` when the directory is missing.
 */
export declare function skippedLocaleDirectories(dir: string, list?: (at: string) => DirectoryEntry[]): string[];
