export type HistoryEntry = {
    /** When it ran (ISO 8601). */
    readonly at: string;
    /** The commit it ran at, or null for a working tree with changes. */
    readonly commit: string | null;
    /** A hash of the flow file that ran. */
    readonly flow: string;
    readonly status: 'green' | 'red';
    readonly reason: string;
};
export type RunHistory = {
    readonly formatVersion: 1;
    readonly variants: Readonly<Record<string, readonly HistoryEntry[]>>;
};
export declare const EMPTY_HISTORY: RunHistory;
/** How many runs of each variant are kept. */
export declare const HISTORY_LIMIT = 20;
export type RunRecord = {
    readonly id: string;
    readonly flow: string;
    readonly status: 'green' | 'red';
    readonly reason: string;
};
/** A history file's contents, or the empty history for none; anything else fails. */
export declare const parseRunHistory: (raw: unknown, file: string) => RunHistory;
/** The history with this run's results added, the oldest dropped past the limit. */
export declare const recordRun: (history: RunHistory, records: readonly RunRecord[], run: {
    readonly at: string;
    readonly commit: string | null;
}) => RunHistory;
export type Flaky = {
    readonly id: string;
    readonly commit: string;
    readonly green: number;
    readonly red: number;
    /** Why it last failed with that flow at that commit. */
    readonly lastReason: string;
};
/** The variants that both passed and failed with one flow at one commit, by id. */
export declare const flakyVariants: (history: RunHistory) => Flaky[];
/** Each variant's result in its latest run, by variant name. */
export declare const latestResults: (history: RunHistory) => Map<string, 'green' | 'red'>;
