import type { ReviewSummary } from './variants.mts';
export type ScenarioSnapshot = {
    /** `<story id>--<slug>`. */
    readonly key: string;
    readonly hash: string;
    /** Its namespaces (`unclassified` alone when nothing classified it); empty for none. */
    readonly namespaces: readonly string[];
};
export type StorySnapshot = {
    readonly id: string;
    readonly area: string;
    readonly hash: string;
    readonly scenarios: readonly ScenarioSnapshot[];
};
export declare const CHANGES: readonly ['added', 'changed', 'removed'];
export type Change = (typeof CHANGES)[number];
export type StoryChange = {
    readonly id: string;
    readonly area: string;
    readonly change: Change;
};
export type ScenarioChange = ScenarioSnapshot & {
    readonly area: string;
    readonly change: Change;
};
export type Changes = {
    readonly stories: readonly StoryChange[];
    readonly scenarios: readonly ScenarioChange[];
};
/** The stories and scenarios added, changed and removed from `before` to `after`. */
export declare const diffSnapshots: (before: readonly StorySnapshot[], after: readonly StorySnapshot[]) => Changes;
/** The keys of the scenarios a refresh added or changed: what its proposals are for. */
export declare const freshKeys: (changes: Changes) => Set<string>;
export type RefreshReport = {
    /** The commit imported before, or null for a first import. */
    readonly from: string | null;
    readonly to: string;
    readonly changes: Changes;
    readonly review: ReviewSummary;
    /** Added or changed scenarios no rule or reviewed entry classifies. */
    readonly unclassified: readonly string[];
};
