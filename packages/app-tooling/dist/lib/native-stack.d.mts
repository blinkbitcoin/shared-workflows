#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
export declare const STACKS: string[];
/**
 * The stack, as `{ stack, reason }`, from what the rule reads: the input, the
 * consumer's dependencies (both tables merged), and whether git tracks ios/.
 * An input that is neither stack nor empty is an error, not a guess.
 */
export declare function resolveNativeStack({ input, dependencies, iosTracked }?: {
    dependencies?: {} | undefined;
    input?: string | undefined;
    iosTracked?: boolean | undefined;
}): {
    stack: string;
    reason: string;
};
/**
 * Whether git tracks anything under `dir` in the repository at `root`. Outside
 * a git repository, or without git at all, nothing is tracked.
 */
export declare function isTracked(root: any, dir: any, run?: typeof spawnSync): boolean;
/**
 * package.json's dependencies and devDependencies, merged. No package.json is
 * no dependencies; one that does not parse is an error naming the file.
 */
export declare function readDependencies(root: any, read?: typeof readText): any;
/** A file's text, or null when it cannot be read. */
export declare function readText(file: any): string | null;
/** The stack of the repository at `root`, as `{ stack, reason }`. */
export declare function nativeStack(root: any, input?: string, { read, tracked }?: {
    read?: typeof readText | undefined;
    tracked?: typeof isTracked | undefined;
}): {
    stack: string;
    reason: string;
};
export declare function parseArgs(argv: any, cwd?: string): {
    root: string;
    input: string;
};
/** Command-line entry; returns the exit code. */
export declare function main(argv?: string[], { stdout, stderr, cwd, read, tracked }?: {
    cwd?: string | undefined;
    read?: typeof readText | undefined;
    stderr?: (NodeJS.WriteStream & {
        fd: 2;
    }) | undefined;
    stdout?: (NodeJS.WriteStream & {
        fd: 1;
    }) | undefined;
    tracked?: typeof isTracked | undefined;
}): 0 | 1;
