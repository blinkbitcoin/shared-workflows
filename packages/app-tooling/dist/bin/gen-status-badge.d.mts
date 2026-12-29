#!/usr/bin/env node
import { type Badge } from '../lib/badge.mts';
/** Write `<name>.svg` + `<name>.json` into `outDir`; returns the badge. */
export declare function writeStatusBadge({ outDir, name, label, result, }: {
    outDir?: string;
    name?: string;
    label?: string;
    result?: string;
}): Badge;
/** Command-line entry; returns the exit code. */
export declare function main(argv?: string[], { log, error }?: {
    log?: (line: string) => void;
    error?: (line: string) => void;
}): number;
