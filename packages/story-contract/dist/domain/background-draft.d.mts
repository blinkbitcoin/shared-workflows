import type { StatusKind } from './status.mts';
export declare const DRAFT_KINDS: readonly ['valid', 'drafted', 'rules', 'unclassified', 'no-given'];
export type DraftKind = (typeof DRAFT_KINDS)[number];
export type Draft = {
    readonly id: string;
    readonly kind: DraftKind;
    /** The namespaces the story's scenarios run in, in the order first met. */
    readonly namespaces: readonly string[];
    /** The Given the drafted Background sets its namespace with; null unless drafted. */
    readonly given: string | null;
    /** For a story in several namespaces, a Rule per namespace with its Given; else none. */
    readonly rules: readonly DraftRule[];
};
export type DraftRule = {
    readonly namespace: string;
    readonly given: string;
};
/** A story as drafting sees it: each scenario's namespaces, and whether it is invalid. */
export type DraftInput = {
    readonly id: string;
    readonly scenarios: readonly {
        readonly namespaces: readonly string[];
        readonly invalid: boolean;
    }[];
};
export declare const draftFor: (input: DraftInput, givens: ReadonlyMap<string, string>) => Draft;
/**
 * A story's Gherkin with the Given first in its Background: added to the one it has, or in
 * a new Background before its first scenario, indented as that scenario is.
 */
export declare const withBackground: (gherkin: readonly string[], given: string) => string[];
/** A story's Gherkin as its header (the Feature, its description and Background) and scenarios. */
export type Blocks = {
    readonly header: readonly string[];
    readonly scenarios: readonly string[][];
};
export declare const scenarioBlocks: (gherkin: readonly string[]) => Blocks | null;
/**
 * A story's Gherkin as a Rule per namespace, each with a Background setting it and the
 * scenarios that run in it (each scenario's namespaces, in order).
 */
export declare const withRules: (blocks: Blocks, namespaces: readonly (readonly string[])[], rules: readonly DraftRule[]) => string[];
/** A story to patch in its area file: the line of its heading, and its drafted Gherkin. */
export type Patch = {
    readonly line: number;
    readonly gherkin: readonly string[];
};
/**
 * An area file with each patched story's Background drafted in. Patches go last line first,
 * so each one's line still holds when it is applied.
 */
export declare const patchArea: (text: string, patches: readonly Patch[]) => string;
export type Rejected = {
    readonly id: string;
    readonly reason: string;
};
export type DraftResult = {
    readonly drafts: readonly Draft[];
    readonly rejected: readonly Rejected[];
    /** The area files written, relative to `out`. */
    readonly written: readonly string[];
    /** Variants by status now, and as they would be with the drafts in. */
    readonly before: Readonly<Partial<Record<StatusKind, number>>>;
    readonly after: Readonly<Partial<Record<StatusKind, number>>>;
};
