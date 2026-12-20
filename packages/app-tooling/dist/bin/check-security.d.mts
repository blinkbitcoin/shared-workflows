#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
export declare const SCAN: string;
/** Command-line entry; returns the exit code. */
export declare function main(argv?: string[], { run, cwd, log }?: {
    cwd?: string | undefined;
    log?: ((...data: any[]) => void) | undefined;
    run?: typeof spawnSync | undefined;
}): number;
