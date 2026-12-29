#!/usr/bin/env node
/** Command-line entry; returns the exit code. */
export declare function main(argv?: string[], { env, log, error, run, }?: {
    env?: NodeJS.ProcessEnv;
    log?: (line: string) => void;
    error?: (line: string) => void;
    run?: (args: string[]) => number;
}): number;
