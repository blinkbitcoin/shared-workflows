#!/usr/bin/env node
declare const bundle: (args: any) => number;
/** Command-line entry; returns the exit code. */
export declare function main(argv?: string[], { env, log, error, run }?: {
    env?: NodeJS.ProcessEnv | undefined;
    error?: ((...data: any[]) => void) | undefined;
    log?: ((...data: any[]) => void) | undefined;
    run?: typeof bundle | undefined;
}): number;
export {};
