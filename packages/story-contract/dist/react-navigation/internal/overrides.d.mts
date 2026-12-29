import type { Action, Selector } from '../../dsl/index.mts';
export type ScreenOverride = {
    readonly titles: readonly string[];
    /** Replaces the derived path when given; null drops it. */
    readonly reach?: {
        readonly from: string | null;
        readonly actions: readonly Action[];
    } | null;
    /** Replaces the derived landmarks when given. */
    readonly landmarks?: readonly Selector[];
    readonly requires: readonly string[];
    /** The namespaces (kinds of account) its path holds for; absent, every one. */
    readonly namespaces?: readonly string[];
    /**
     * The namespaces whose launch lands on it (a logged-out app opens on Get Started): for
     * them it needs no path, which comes before any other.
     */
    readonly startsIn?: readonly string[];
};
export type RequiresRule = {
    readonly routes: RegExp;
    readonly requires: readonly string[];
};
export type Overrides = {
    readonly rules: readonly RequiresRule[];
    readonly screens: ReadonlyMap<string, ScreenOverride>;
};
export type OverrideContext = {
    readonly routes: ReadonlySet<string>;
    /** The app's string for a translation key; fails on a key it does not have. */
    readonly string: (key: string) => string;
};
/** The overlay, checked against the app's routes and strings. */
export declare const parseOverrides: (raw: unknown, context: OverrideContext) => Overrides;
