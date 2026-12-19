import { type PendingKind, type PendingStep } from './resolution.mts';
/** A scenario variant as far as readiness goes: its name and its pending steps. */
type ScenarioOutcome = {
    readonly namespace: string | null;
    readonly storyId: string;
    readonly slug: string;
    readonly pending: readonly PendingStep[];
};
/** Step patterns a definition can answer; the other pending kinds are the app's or the map's. */
export declare const PROPOSABLE: ReadonlySet<PendingKind>;
/** What holds a scenario back, each once: its step patterns, missing texts and screens. */
export declare const missingPieces: (outcome: Pick<ScenarioOutcome, 'pending'>) => string[];
/** How many distinct step lines a pending scenario still needs. */
export declare const missingSteps: (outcome: Pick<ScenarioOutcome, 'pending'>) => number;
export type Unlock = {
    /** Scenarios it would complete, each counted 1/n when n pieces hold it back. */
    readonly weighted: number;
    /** Scenarios it alone holds back. */
    readonly alone: number;
};
/** The weighted unlock of every proposable pattern of the outcomes. */
export declare const unlocks: (outcomes: readonly ScenarioOutcome[]) => Map<string, Unlock>;
/** The most missing steps a scenario may have to count as close to ready. */
export declare const CLOSE = 3;
/** Pending scenarios that miss the same pieces, close to ready. */
export type ReadinessGroup = {
    /** The pieces they miss, joined with ` + `. */
    readonly missing: string;
    readonly scenarios: readonly string[];
};
export type Closeness = {
    /** How many steps hold the scenarios back: 1 to CLOSE. */
    readonly steps: number;
    readonly total: number;
    /** By the pieces they miss, the largest group first. */
    readonly groups: readonly ReadinessGroup[];
};
/** The pending scenarios one, two and three steps from ready, grouped by what they miss. */
export declare const closestToReady: (outcomes: readonly ScenarioOutcome[]) => Closeness[];
export {};
