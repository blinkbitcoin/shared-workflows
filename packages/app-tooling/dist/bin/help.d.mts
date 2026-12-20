#!/usr/bin/env node
/** The help lines for a Makefile's text: sorted, one per target, padded to the longest name. */
export declare function helpLines(text: any, { colour }?: {
    colour?: boolean | undefined;
}): string[];
/** `--root DIR`, as `{ root }`. */
export declare function parseArgs(argv: any, cwd: any): {
    root: any;
};
declare const readOrNull: (file: any) => string | null;
/** Command-line entry; returns the exit code. */
export declare function main(argv?: string[], { log, error, cwd, read, env, isTTY, }?: {
    cwd?: string | undefined;
    env?: NodeJS.ProcessEnv | undefined;
    error?: ((...data: any[]) => void) | undefined;
    isTTY?: boolean | undefined;
    log?: ((...data: any[]) => void) | undefined;
    read?: typeof readOrNull | undefined;
}): 0 | 1;
export {};
