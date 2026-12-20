import { type FileSummary, type Totals } from './coverage-merge.mts';
export declare const VERDICTS: readonly ['needs-story', 'delete', 'keep'];
export type Verdict = (typeof VERDICTS)[number];
export type Decision = {
    readonly verdict: Verdict;
    readonly reason: string | null;
};
export type Decisions = ReadonlyMap<string, Decision>;
/** The decisions file's object, or none when there is no file. */
export declare const parseDecisions: (raw: unknown) => Decisions;
/** What knip reports unused: whole files, and exports by file. */
export type KnipFindings = {
    readonly files: ReadonlySet<string>;
    readonly exports: ReadonlyMap<string, ReadonlySet<string>>;
};
/** A `knip --reporter json` report: `{ issues: [{ file, files: [...], exports: [{ name }] }] }`. */
export declare const parseKnip: (raw: unknown) => KnipFindings;
export type Gap = {
    /** What a decision is keyed by: the file, or `file#function`. */
    readonly key: string;
    readonly file: string;
    /** The function, for a function no flow called; null for a file no flow loaded. */
    readonly fn: {
        readonly name: string;
        readonly line: number;
    } | null;
    /** What Jest's coverage says of it; null without a Jest report. */
    readonly jest: string | null;
    /** What knip says of it; null when knip has nothing, or there is no knip report. */
    readonly knip: string | null;
    /**
     * Whether the flows ran it, but only in their setup or the state a story started in (a
     * developer-screen login, the app starting): no story's own steps did.
     */
    readonly setup: boolean;
    readonly decision: Decision | null;
};
export type Gaps = {
    readonly neverLoaded: readonly Gap[];
    readonly uncalled: readonly Gap[];
    /** Decisions on what is no longer a gap. */
    readonly stale: readonly string[];
};
export type GapInput = {
    /** Every file in scope, relative to the root. */
    readonly scope: readonly string[];
    /** What the stories' own steps ran, by file, paths relative to the root. */
    readonly loaded: readonly FileSummary[];
    /** What any part of any flow ran, setup included, by path. */
    readonly setup: ReadonlyMap<string, FileSummary>;
    /** The text of the loaded files, by path: what their unnamed functions are keyed by. */
    readonly sources: ReadonlyMap<string, string>;
    /** Jest's coverage of each file, relative to the root; null without a Jest report. */
    readonly jest: ReadonlyMap<string, FileSummary> | null;
    readonly knip: KnipFindings | null;
    readonly decisions: Decisions;
};
export declare const coverageGaps: (input: GapInput) => Gaps;
/** What `coverage` found, as e2e-gaps.md shows it. */
export type CoverageReport = {
    /** The files in scope. */
    readonly scope: number;
    /** The files in scope the flows loaded, and how much of them ran. */
    readonly loaded: Totals;
    /** The stories that sent coverage. */
    readonly stories: number;
    /**
     * The stories green in their latest run, and the files their steps ran: the coverage a
     * passing test stands behind, where a red story's counts only up to the step it failed at.
     */
    readonly green: {
        readonly stories: number;
        readonly files: number;
    };
    /** Files with more than one version in the run (`coverage-merge.mts`). */
    readonly superseded: readonly string[];
    readonly gaps: Gaps;
};
