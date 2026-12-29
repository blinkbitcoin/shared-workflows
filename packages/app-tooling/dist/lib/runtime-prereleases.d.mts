/** The runtime fields of a package.json: what ships in the app. */
export declare const RUNTIME_FIELDS: readonly ['dependencies', 'optionalDependencies'];
export type RuntimeField = (typeof RUNTIME_FIELDS)[number];
/** The runtime tables of a package.json. */
export type RuntimeManifest = Partial<Record<RuntimeField, Record<string, unknown>>>;
/** As much of a dependencyAge exception as allowing a prerelease reads. */
export interface PrereleaseRule {
    name: string;
    version?: string;
    until?: string;
}
/** The prerelease a spec names. */
export interface Prerelease {
    version: string;
    range: string;
}
/** A runtime dependency on a prerelease, and the rule that names it. */
export interface RuntimePrerelease<Rule extends PrereleaseRule = PrereleaseRule> extends Prerelease {
    field: RuntimeField;
    name: string;
    spec: string;
    rule: Rule | undefined;
    allowed: boolean;
}
/**
 * The prerelease a spec names, `{ version, range }` (the prerelease version,
 * and the spec without its alias), or null when it names none.
 */
export declare function prereleaseIn(spec: string): Prerelease | null;
/** Whether `name` matches a rule's name, `*` standing for any run of characters. */
export declare function nameMatches(pattern: string, name: string): boolean;
/** Whether a rule's `until` day is over at `now` (the day itself still holds). */
export declare const lapsed: (rule: Partial<PrereleaseRule>, now: number) => boolean;
/**
 * The first rule that names this prerelease: by the dependency's name or the
 * package its alias names, and, when the rule has a `version`, by the
 * prerelease version or the whole range. A lapsed rule is still returned, so a
 * caller can say it lapsed; `allows` says whether it holds at `now`.
 */
export declare function prereleaseRule<Rule extends PrereleaseRule>(name: string, spec: string, prerelease: Prerelease, rules: Rule[]): Rule | undefined;
/** Whether a rule allows a prerelease at `now`: there is one and it has not lapsed. */
export declare const allows: (rule: Partial<PrereleaseRule> | undefined, now: number) => boolean;
/**
 * Every prerelease among a package.json's runtime dependencies, in field
 * order: `{ field, name, spec, version, range, rule, allowed }`.
 */
export declare function runtimePrereleases<Rule extends PrereleaseRule>(manifest: RuntimeManifest | null | undefined, rules: Rule[], now: number): RuntimePrerelease<Rule>[];
