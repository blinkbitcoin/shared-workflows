#!/usr/bin/env node
export declare const SUMMARY_PATH = "coverage/coverage-summary.json";
/** Files in a coverage-summary.json with no statements at all. */
/** Istanbul's `coverage-summary.json`, as read here: a row per file, and the `total` row. */
export type CoverageSummary = Record<string, {
    statements?: {
        total?: number;
    };
}>;
export declare function emptyCoverageFiles(summary: CoverageSummary): string[];
/** Rows in a coverage-summary.json, excluding the `total` row. */
export declare function summaryFiles(summary: CoverageSummary): string[];
/** One report line per empty file, pointing at the fix. */
export declare function formatEmptyFiles(files: string[], root?: string): string[];
/**
 * Read and parse the summary. An absent or unreadable report is a failure, not
 * a pass: without it the check would be silently vacuous, which is exactly what
 * happens if `json-summary` is dropped from `coverageReporters`.
 */
export declare function readSummary(file?: string): {
    summary: CoverageSummary;
    error?: undefined;
} | {
    summary?: undefined;
    error: string;
};
/** Command-line entry; returns the exit code. */
export declare function main(summaryFile?: string, { log, error }?: {
    log?: (line: string) => void;
    error?: (line: string) => void;
}): number;
