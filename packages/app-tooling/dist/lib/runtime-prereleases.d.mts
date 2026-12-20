/** The runtime fields of a package.json: what ships in the app. */
export declare const RUNTIME_FIELDS: string[];
/**
 * The prerelease a spec names, `{ version, range }` (the prerelease version,
 * and the spec without its alias), or null when it names none.
 */
export declare function prereleaseIn(spec: any): {
    version: any;
    range: any;
} | null;
/** Whether `name` matches a rule's name, `*` standing for any run of characters. */
export declare function nameMatches(pattern: any, name: any): boolean;
/** Whether a rule's `until` day is over at `now` (the day itself still holds). */
export declare const lapsed: (rule: any, now: any) => boolean;
/**
 * The first rule that names this prerelease: by the dependency's name or the
 * package its alias names, and, when the rule has a `version`, by the
 * prerelease version or the whole range. A lapsed rule is still returned, so a
 * caller can say it lapsed; `allows` says whether it holds at `now`.
 */
export declare function prereleaseRule(name: any, spec: any, prerelease: any, rules: any): any;
/** Whether a rule allows a prerelease at `now`: there is one and it has not lapsed. */
export declare const allows: (rule: any, now: any) => boolean;
/**
 * Every prerelease among a package.json's runtime dependencies, in field
 * order: `{ field, name, spec, version, range, rule, allowed }`.
 */
export declare function runtimePrereleases(manifest: any, rules: any, now: any): {
    version: any;
    range: any;
    field: string;
    name: string;
    spec: string;
    rule: any;
    allowed: boolean;
}[];
