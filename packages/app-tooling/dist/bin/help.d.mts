#!/usr/bin/env node
/** The help lines for a Makefile's text: sorted, one per target, padded to the longest name. */
export declare function helpLines(text: string, { colour }?: {
    colour?: boolean;
}): string[];
/** `--root DIR`, as `{ root }`. */
export declare function parseArgs(argv: string[], cwd: string): {
    root: string;
};
/** Command-line entry; returns the exit code. */
export declare function main(argv?: string[], { log, error, cwd, read, env, isTTY, }?: {
    log?: (line: string) => void;
    error?: (line: string) => void;
    cwd?: string;
    read?: (file: string) => string | null;
    env?: Record<string, string | undefined>;
    isTTY?: boolean;
}): number;
