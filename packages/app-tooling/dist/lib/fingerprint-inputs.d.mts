/** The platforms a native fingerprint is taken for. */
export declare const PLATFORMS: string[];
/** A release's version inputs, empty, and as a later release sets them. */
export declare const NO_VERSIONS: {
    APP_VERSION: string;
    APP_BUILD_NUMBER: string;
};
export declare const BUMPED_VERSIONS: {
    APP_VERSION: string;
    APP_BUILD_NUMBER: string;
};
/** A fingerprint hash: @expo/fingerprint's default algorithm is SHA-1. */
export declare const HASH_PATTERN: RegExp;
/**
 * The patterns a .fingerprintignore adds: the library appends every non-empty
 * trimmed line, and a comment line is a pattern that matches nothing, so it is
 * left out here.
 */
export declare function ignoreFileLines(text: string): string[];
/**
 * What is wrong with an app's fingerprint inputs: its loaded
 * fingerprint.config.js and the text of its .fingerprintignore ('' when it has
 * none). An empty list is a pass.
 */
export declare function fingerprintInputProblems(config: unknown, ignoreFileText?: string): string[];
/**
 * A `node -e` program that prints the app's fingerprint hash for `platform`,
 * reaching the library through a plain require from the working directory. Not
 * through node_modules/.bin/fingerprint: its shim exports NODE_PATH, and can
 * make a package resolve inside that one invocation and nowhere else.
 */
export declare function hashProgram(platform: string): string;
