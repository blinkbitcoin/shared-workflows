#!/usr/bin/env node
import { copyFileSync, existsSync } from 'node:fs';
/** Command-line entry; returns the exit code. */
export declare function main(argv?: string[], { cwd, log, error, run, exists, copy, }?: {
    copy?: typeof copyFileSync | undefined;
    cwd?: string | undefined;
    error?: ((...data: any[]) => void) | undefined;
    exists?: typeof existsSync | undefined;
    log?: ((...data: any[]) => void) | undefined;
    run?: ((command: any, args: any, options: any) => import("node:child_process").SpawnSyncReturns<string>) | undefined;
}): number;
