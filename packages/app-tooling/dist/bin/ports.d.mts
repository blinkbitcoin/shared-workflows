#!/usr/bin/env node
/** Command-line entry; returns the exit code. */
export declare function main(argv?: string[], { env, cwd, log, error, read, }?: {
    cwd?: string | undefined;
    env?: NodeJS.ProcessEnv | undefined;
    error?: ((...data: any[]) => void) | undefined;
    log?: ((...data: any[]) => void) | undefined;
    read?: ((file: any) => string | null) | undefined;
}): 0 | 2;
