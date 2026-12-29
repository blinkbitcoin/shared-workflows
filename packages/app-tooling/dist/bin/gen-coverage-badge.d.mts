#!/usr/bin/env node
import { BADGE_DIR, type Coverage, SUMMARY_PATH } from '../lib/badge.mts';
export { BADGE_DIR, SUMMARY_PATH };
/** `--name value` out of argv, or `fallback`. */
export declare function argValue(argv: readonly string[], name: string, fallback: string): string;
/**
 * Write `coverage.svg` + `coverage.json` into `outDir` and return the rendered
 * `{ message, color, detail }`. `status` non-null renders a placeholder and
 * reads no summary at all.
 */
export declare function writeCoverageBadge({ outDir, summaryFile, status, }?: {
    outDir?: string;
    summaryFile?: string;
    status?: string | null;
}): Coverage;
/** Command-line entry; returns the exit code. */
export declare function main(argv?: string[], { log, error }?: {
    log?: (line: string) => void;
    error?: (line: string) => void;
}): number;
