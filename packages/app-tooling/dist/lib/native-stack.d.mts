#!/usr/bin/env node
/** The two native stacks a consumer can be. */
export type Stack = 'expo' | 'bare';
export declare const STACKS: Stack[];
/** The stack, and why it is that one. */
export interface NativeStack {
    stack: Stack;
    reason: string;
}
/** A file's text, or null when it cannot be read. */
export type ReadText = (file: string) => string | null;
/** As much of `spawnSync` as isTracked needs. */
export type RunGit = (command: string, args: string[], options: {
    encoding: 'utf8';
}) => {
    status: number | null;
    stdout: string;
};
/** Whether git tracks anything under `dir` in the repository at `root`. */
export type Tracked = (root: string, dir: string) => boolean;
/** What main writes to and reads from, each defaulting to the process. */
export interface NativeStackIo {
    stdout?: {
        write(text: string): unknown;
    };
    stderr?: {
        write(text: string): unknown;
    };
    cwd?: string;
    read?: ReadText;
    tracked?: Tracked;
}
/**
 * The stack, as `{ stack, reason }`, from what the rule reads: the input, the
 * consumer's dependencies (both tables merged), and whether git tracks ios/.
 * An input that is neither stack nor empty is an error, not a guess.
 */
export declare function resolveNativeStack({ input, dependencies, iosTracked, }?: {
    input?: string;
    dependencies?: Record<string, unknown>;
    iosTracked?: boolean;
}): NativeStack;
/**
 * Whether git tracks anything under `dir` in the repository at `root`. Outside
 * a git repository, or without git at all, nothing is tracked.
 */
export declare function isTracked(root: string, dir: string, run?: RunGit): boolean;
/**
 * package.json's dependencies and devDependencies, merged. No package.json is
 * no dependencies; one that does not parse is an error naming the file.
 */
export declare function readDependencies(root: string, read?: ReadText): Record<string, string>;
/** A file's text, or null when it cannot be read. */
export declare function readText(file: string): string | null;
/** The stack of the repository at `root`, as `{ stack, reason }`. */
export declare function nativeStack(root: string, input?: string, { read, tracked }?: {
    read?: ReadText;
    tracked?: Tracked;
}): NativeStack;
export declare function parseArgs(argv: string[], cwd?: string): {
    root: string;
    input: string;
};
/** Command-line entry; returns the exit code. */
export declare function main(argv?: string[], { stdout, stderr, cwd, read, tracked, }?: NativeStackIo): number;
