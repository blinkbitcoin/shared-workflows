import type { ScenarioOutcome } from './report.mts';
/** The order patterns are proposed in: by the scenarios they complete, or by frequency. */
export declare const PATTERN_ORDERS: readonly ['unlock', 'frequency'];
export type PatternOrder = (typeof PATTERN_ORDERS)[number];
/** How many lines and scenarios of a pattern a batch shows the model. */
export declare const EXAMPLE_LINES = 3;
export declare const EXAMPLE_SCENARIOS = 2;
export type ScenarioRef = {
    readonly storyId: string;
    readonly area: string;
    readonly slug: string;
    readonly name: string;
    /** `<story id>--<slug>`: the scenario's flow and override name. */
    readonly key: string;
};
export type PendingPattern = {
    readonly pattern: string;
    readonly count: number;
    /** The scenarios it would complete, each counted 1/n when n pieces hold it back. */
    readonly unlock: number;
    readonly lines: readonly string[];
    readonly scenarios: readonly ScenarioRef[];
};
export type ProposalBatch = {
    readonly name: string;
    readonly patterns: readonly PendingPattern[];
};
/** The pending patterns of the outcomes, optionally of one area, in the order asked. */
export declare const pendingPatterns: (outcomes: readonly ScenarioOutcome[], area: string | null, order: PatternOrder) => PendingPattern[];
/** A batch's name: stable for the same patterns, so a re-run maps to the same files. */
export declare const batchName: (patterns: readonly PendingPattern[]) => string;
export type BatchPlan = {
    readonly top: number;
    readonly size: number;
};
/** The first `top` patterns, in batches of `size`. */
export declare const planBatches: (patterns: readonly PendingPattern[], { top, size }: BatchPlan) => ProposalBatch[];
/** Every scenario a batch shows, each once, in order. */
export declare const batchScenarios: (batch: ProposalBatch) => ScenarioRef[];
