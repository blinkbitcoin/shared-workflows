#!/usr/bin/env node
/** The arguments, as `{ root, config, out }`. */
export declare function parseArgs(argv: any, cwd: any): {
    root: any;
    config: string;
    out: null;
};
/** Command-line entry; returns the exit code. */
export declare function main(argv?: string[], { log, error, cwd }?: {
    cwd?: string | undefined;
    error?: ((...data: any[]) => void) | undefined;
    log?: ((...data: any[]) => void) | undefined;
}): 0 | 1;
