#!/usr/bin/env node
/** What the command line asks for. */
export interface ResolveOptions {
    root: string;
    config: string;
    out: string;
}
/** The arguments, as `{ root, config, out }`. */
export declare function parseArgs(argv: readonly string[], cwd: string): ResolveOptions;
/** Command-line entry; returns the exit code. */
export declare function main(argv?: string[], { log, error, cwd, }?: {
    log?: (line: string) => void;
    error?: (line: string) => void;
    cwd?: string;
}): number;
