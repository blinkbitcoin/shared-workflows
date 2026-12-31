import type { ScenarioOutcome } from './outcome.mts';
export type Shard = {
    readonly index: number;
    readonly total: number;
};
export type RunSelection = {
    /** The smoke set (`contract.smoke`), when the run is of it alone; null: every story. */
    readonly smoke: readonly string[] | null;
    /** Requirements whose variants are left out (`credentials:payments`). */
    readonly without: readonly string[];
    readonly shard: Shard | null;
    /** The variants a change can affect, when the run is of those alone; null: every one. */
    readonly affected: ReadonlySet<string> | null;
};
export type Selected = {
    readonly outcomes: readonly ScenarioOutcome[];
    /** How many variants each requirement left out. */
    readonly leftOut: Readonly<Record<string, number>>;
};
export declare const selectRun: (outcomes: readonly ScenarioOutcome[], { smoke, without, shard, affected }: RunSelection) => Selected;
/**
 * Fails on a name in the smoke set that no story has, or whose story cannot run: a set that
 * shrinks unseen proves less.
 */
export declare const checkSmoke: (outcomes: readonly ScenarioOutcome[], smoke: readonly string[]) => void;
/** Fails on a requirement no story has: misspelt, it would leave out nothing and say nothing. */
export declare const checkWithout: (outcomes: readonly ScenarioOutcome[], without: readonly string[]) => void;
