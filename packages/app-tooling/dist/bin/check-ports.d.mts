#!/usr/bin/env node
/** The tracked files under `root`, relative, NUL-separated by git so any name survives. */
export declare function trackedFiles(root: any): string[];
/** `file:line: text` for every line of `files` that uses one of the ports as a port. */
export declare function offenders(root: any, files: any, pattern: any, { isText, read }?: {
    isText?: ((absolute: any) => boolean) | undefined;
    read?: ((absolute: any) => string) | undefined;
}): any[];
/** Command-line entry; returns the exit code. */
export declare function main(argv?: string[], { cwd, log, error, list, scan, env }?: {
    cwd?: string | undefined;
    env?: {} | undefined;
    error?: ((...data: any[]) => void) | undefined;
    list?: typeof trackedFiles | undefined;
    log?: ((...data: any[]) => void) | undefined;
    scan?: typeof offenders | undefined;
}): 0 | 1 | 2;
