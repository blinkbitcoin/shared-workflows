#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
export declare const REMOTE_SETUP: string;
/** Command-line entry; returns the exit code. */
export declare function main(argv?: string[], { run, env, log }?: {
    env?: NodeJS.ProcessEnv | undefined;
    log?: ((...data: any[]) => void) | undefined;
    run?: typeof spawnSync | undefined;
}): number;
