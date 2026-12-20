import type { ScenarioOutcome } from './outcome.mts';
import { type Orphan } from './review.mts';
import type { StatusKind } from './status.mts';
/** The status of a scenario whose variants (at least one) have these. */
export declare const scenarioStatus: (kinds: readonly StatusKind[]) => StatusKind;
/** The variants of each scenario, in order: grouped by flow name. */
export declare const scenariosOf: (outcomes: readonly ScenarioOutcome[]) => ScenarioOutcome[][];
/** A scenario in more than one namespace whose variants differ, with each one's status. */
export type DifferingScenario = {
    readonly flow: string;
    readonly area: string;
    /** Namespace → status, in the scenario's namespace order. */
    readonly statuses: Readonly<Record<string, StatusKind>>;
};
export type SameBehaviour = {
    /** Scenarios that run in more than one namespace. */
    readonly scenarios: number;
    /** The namespaces those scenarios run in, in order of first appearance. */
    readonly namespaces: readonly string[];
    readonly differ: readonly DifferingScenario[];
};
/** The scenarios verified in several namespaces, and those whose variants end differently. */
export declare const sameBehaviour: (scenarios: readonly (readonly ScenarioOutcome[])[]) => SameBehaviour;
/** A scenario held for review, its variants' namespaces, and why. */
export type ReviewItem = {
    readonly flow: string;
    readonly namespaces: readonly string[];
    readonly reason: string;
};
export type ReviewSummary = {
    /** Scenarios whose reviewed entries went stale (their variants are needs-review). */
    readonly stale: readonly ReviewItem[];
    /** Reviewed entries for no scenario, each with why. */
    readonly orphans: readonly string[];
};
export declare const reviewOf: (scenarios: readonly (readonly ScenarioOutcome[])[], orphans: readonly Orphan[]) => ReviewSummary;
