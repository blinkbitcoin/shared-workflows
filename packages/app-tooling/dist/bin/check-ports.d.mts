#!/usr/bin/env node
/** The tracked files under `root`, relative, NUL-separated by git so any name survives. */
export declare function trackedFiles(root: string): string[];
/** `file:line: text` for every line of `files` that uses one of the ports as a port. */
export declare function offenders(root: string, files: string[], pattern: RegExp, { isText, read, }?: {
    isText?: (absolute: string) => boolean;
    read?: (absolute: string) => string;
}): string[];
/** Command-line entry; returns the exit code. */
export declare function main(argv?: string[], { cwd, log, error, list, scan, env, }?: {
    cwd?: string;
    log?: (line: string) => void;
    error?: (line: string) => void;
    list?: (root: string) => string[];
    scan?: (root: string, files: string[], pattern: RegExp) => string[];
    env?: Record<string, string | undefined>;
}): number;
