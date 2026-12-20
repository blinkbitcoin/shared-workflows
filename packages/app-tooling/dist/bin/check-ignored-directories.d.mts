#!/usr/bin/env node
import { existsSync } from 'node:fs';
/** The arguments, as `{ root, directories, worktrees }`. */
export declare function parseArgs(argv: any, cwd: any): {
    root: any;
    directories: any[];
    worktrees: string;
    stack: string;
};
/** Whether a list entry names `directory`: `dir`, `/dir`, `dir/`, `dir/**`, `**\/dir`. */
export declare function namesDirectory(entry: any, directory: any): boolean;
/** Strips `//` and `/* *\/` comments outside strings, for JSON with comments. */
export declare function stripComments(text: any): any;
/**
 * A Biome configuration with what its `extends` files hold merged in. Biome
 * concatenates `files.includes` base first, so a negated entry a shared preset
 * holds skips the directory as surely as one of the app's own. A relative
 * specifier is a path from the configuration's directory; anything else is a
 * package export, resolved from the configuration the way Node resolves it.
 * `//` (the monorepo root) has no file of its own here and is left out.
 */
export declare function biomeExtends(config: any, file: any, { read, resolve }: {
    read: any;
    resolve: any;
}, seen?: Set<any>): any;
/** Node's resolution of `specifier` from `file`, package exports included. */
declare const resolveFrom: (specifier: any, file: any) => string;
export declare const TEXT_CHECKS: ({
    tool: string;
    files: string[];
    parse: (text: any) => any;
    expand: typeof biomeExtends;
    skips: (config: any, dir: any) => any;
    fix: (dir: any) => string;
} | {
    expand?: undefined;
    tool: string;
    files: string[];
    parse: (text: any) => any;
    skips: (config: any, dir: any) => any;
    fix: (dir: any) => string;
})[];
/**
 * Whether oxlint's `patterns` ignore `file`, a path relative to the
 * configuration's directory: a pattern ignores a path when it matches the path
 * or one of its parent directories. A negated pattern (`!...`) matches
 * nothing here; the Expo preset holds none.
 */
export declare function oxlintIgnores(patterns: any, file: any): any;
/**
 * Runs `code` in a child node in `root` and returns what it printed, as JSON.
 * Coverage collection is off in the child: what it loads is the repository's
 * configuration, not this package.
 */
export declare function evaluate(code: any, args: any, root: any): any;
/** Where Jest would still walk into `dir`, one line each, for a loaded configuration. */
export declare function jestProblems(config: any, root: any, dir: any, worktrees: any): string[];
/** Where Metro's blockList misses `dir` or blocks too much, one line each. */
export declare function metroProblems(blockList: any, root: any, dir: any, stack?: string): string[];
/** The zizmor calls among `git grep` lines (`file:line:text`) that do not pass --config. */
export declare function zizmorProblems(lines: any): any;
/**
 * Every line of a tracked file, less markdown, that calls zizmor with an
 * option, as `file:line:text`. git grep rather than reading each file: it skips
 * binaries, and it exits 1 for "no match", which is not a failure.
 */
export declare function zizmorCalls(root: any, env?: NodeJS.ProcessEnv): string[];
/** Command-line entry; returns the exit code. */
export declare function main(argv?: string[], { log, error, cwd, read, exists, grep, run, resolve, stackOf, }?: {
    cwd?: string | undefined;
    error?: ((...data: any[]) => void) | undefined;
    exists?: typeof existsSync | undefined;
    grep?: typeof zizmorCalls | undefined;
    log?: ((...data: any[]) => void) | undefined;
    read?: ((file: any) => string) | undefined;
    resolve?: typeof resolveFrom | undefined;
    run?: typeof evaluate | undefined;
    stackOf?: ((root: any, input: any) => string) | undefined;
}): 0 | 1;
export {};
