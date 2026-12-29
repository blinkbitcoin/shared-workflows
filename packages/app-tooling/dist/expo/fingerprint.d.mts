/**
 * A configuration `sourceSkips` REPLACES @expo/fingerprint's
 * DEFAULT_SOURCE_SKIPS rather than merging with it (normalizeOptionsAsync
 * spreads the configuration over the defaults), so the default is listed
 * explicitly. This is exactly `DEFAULT_SOURCE_SKIPS | ExpoConfigVersions`:
 *
 *   - PackageJsonAndroidAndIosScriptsIfNotContainRun - the library default
 *   - ExpoConfigVersions - version, buildNumber and versionCode change on every
 *     release but never change the native runtime, so they must not
 *     invalidate OTA updates
 *
 * Names, not numbers: `normalizeSourceSkips` accepts enum names, so the app's
 * configuration file needs no `require('@expo/fingerprint')` - and a failed
 * require there would be swallowed by the library, which catches, logs only
 * under DEBUG, and silently falls back to its defaults.
 */
export declare const SOURCE_SKIPS: string[];
/**
 * Paths that cannot change the native runtime, so they must not change the
 * fingerprint. What a `.fingerprintignore` used to hold: the library appends
 * that file's lines to these, so the two are the same list.
 *
 * `scripts/` is CI and developer tooling only. `plugins/` and `modules/` are
 * top-level siblings, not children of `scripts/` - they DO reach the native
 * projects and are deliberately left fingerprinted.
 */
export declare const IGNORE_PATHS: string[];
/**
 * @param {object} [options]
 * @param {string[]} [options.ignorePaths] appended to the generic list
 */
export declare function createFingerprintConfig({ ignorePaths }?: {
    ignorePaths?: never[] | undefined;
}): {
    sourceSkips: string[];
    ignorePaths: string[];
};
