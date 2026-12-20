import { type FileCoverage, type FileMaps, type Range, type SessionRecord } from './coverage.mts';
export type Merged = {
    readonly files: readonly FileCoverage[];
    /** Files with more than one version in the run, of which the busiest was kept. */
    readonly superseded: readonly string[];
};
export declare const mergeSessions: (sessions: readonly SessionRecord[], maps: ReadonlyMap<string, FileMaps>) => Merged;
/** The sessions by the story they belong to, stories sorted; those before any story left out. */
export declare const sessionsByStory: (sessions: readonly SessionRecord[]) => Map<string, SessionRecord[]>;
export type Tally = {
    readonly covered: number;
    readonly total: number;
};
export type FunctionHits = {
    readonly name: string;
    readonly line: number;
    /** Where the whole function is: what its key hashes (`function-keys.mts`). */
    readonly loc: Range;
    readonly hits: number;
};
export type FileSummary = {
    readonly path: string;
    readonly statements: Tally;
    readonly branches: Tally;
    readonly functions: readonly FunctionHits[];
};
export declare const summarize: (file: FileCoverage) => FileSummary;
export type Totals = {
    readonly files: number;
    readonly statements: Tally;
    readonly branches: Tally;
    readonly functions: Tally;
};
export declare const totalsOf: (summaries: readonly FileSummary[]) => Totals;
/** A tally as a percentage with one decimal; 100 for nothing to cover. */
export declare const percent: ({ covered, total }: Tally) => number;
