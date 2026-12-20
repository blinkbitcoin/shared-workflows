#!/usr/bin/env node
export declare const SUMMARY_PATH = "coverage/coverage-summary.json";
/** Files in a coverage-summary.json with no statements at all. */
export declare function emptyCoverageFiles(summary: any): string[];
/** Rows in a coverage-summary.json, excluding the `total` row. */
export declare function summaryFiles(summary: any): string[];
/** One report line per empty file, pointing at the fix. */
export declare function formatEmptyFiles(files: any, root?: string): any;
/**
 * Read and parse the summary. An absent or unreadable report is a failure, not
 * a pass: without it the check would be silently vacuous, which is exactly what
 * happens if `json-summary` is dropped from `coverageReporters`.
 */
export declare function readSummary(file?: string): {
    summary: any;
    error?: undefined;
} | {
    summary?: undefined;
    error: string;
};
/** Command-line entry; returns the exit code. */
export declare function main(summaryFile?: string, { log, error }?: {
    error?: ((...data: any[]) => void) | undefined;
    log?: ((...data: any[]) => void) | undefined;
}): 0 | 1;
