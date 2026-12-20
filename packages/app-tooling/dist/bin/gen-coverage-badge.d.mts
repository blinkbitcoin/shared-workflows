#!/usr/bin/env node
import { BADGE_DIR, SUMMARY_PATH } from '../lib/badge.mjs';
export { BADGE_DIR, SUMMARY_PATH };
/** `--name value` out of argv, or `fallback`. */
export declare function argValue(argv: any, name: any, fallback: any): any;
/**
 * Write `coverage.svg` + `coverage.json` into `outDir` and return the rendered
 * `{ message, color, detail }`. `status` non-null renders a placeholder and
 * reads no summary at all.
 */
export declare function writeCoverageBadge({ outDir, summaryFile, status, }?: {
    outDir?: string | undefined;
    status?: null | undefined;
    summaryFile?: string | undefined;
}): {
    message: string;
    color: string;
    detail: string;
};
/** Command-line entry; returns the exit code. */
export declare function main(argv?: string[], { log, error }?: {
    error?: ((...data: any[]) => void) | undefined;
    log?: ((...data: any[]) => void) | undefined;
}): 0 | 1;
