/** The two platforms an app builds for. */
export type Target = 'ios' | 'android';
/** How much a platform is needed on this machine. */
export type Level = 'skip' | 'optional' | 'required';
/** A level, and why. */
export interface Requirement {
    level: Level;
    reason: string;
}
/** `app` is either platform. */
export type PlatformScope = Record<Target | 'app', Requirement>;
/** The `with:` inputs the callers pass, keyed `workflow:input`. */
interface CallerInputs {
    get(key: string): string | undefined;
    has(key: string): boolean;
}
/** As much of check-contract's readConsumer result as the scope reads. */
export interface ScopeConsumer {
    root: string;
    pkg: object | null;
    deps: Record<string, unknown>;
    stack: {
        stack: string;
    };
    uses: {
        has(workflow: string): boolean;
    };
    inputs: CallerInputs;
}
type Exists = (file: string) => boolean;
type Read = (file: string) => string | null;
export declare const PLATFORM_NAMES: Record<Target, string>;
/** app.json's expo.platforms, or null when it names none (Expo's default, both) or cannot be read. */
export declare function expoPlatforms(root: string, read: Read): unknown[] | null;
/**
 * Whether the repository's test-e2e.yml caller runs `target`'s suite: its
 * literal input, else the workflow's default. An expression, or a `with:` the
 * reader could not parse, may turn it on, so it counts.
 */
export declare function e2eRuns(inputs: CallerInputs, target: Target): boolean;
/**
 * `{ ios, android, app }`, each `{ level, reason }`, for `consumer` (what
 * check-contract's readConsumer returns) on a machine of `platform`. A null
 * consumer is a repository that could not be read: everything is required,
 * as nothing says otherwise.
 */
export declare function platformScope(consumer: ScopeConsumer | null, { platform, exists, read }: {
    platform?: string;
    exists: Exists;
    read: Read;
}): PlatformScope;
export {};
