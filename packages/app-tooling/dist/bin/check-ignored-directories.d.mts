#!/usr/bin/env node
import { type Stack } from '../lib/native-stack.mts';
/** The command line of `check-ignored-directories`; `stack` is '' when --native-stack is not passed. */
export interface Options {
    root: string;
    directories: string[];
    worktrees: string;
    stack: Stack | '';
}
/** The arguments, as `{ root, directories, worktrees, stack }`. */
export declare function parseArgs(argv: string[], cwd: string): Options;
/** Whether a list entry names `directory`: `dir`, `/dir`, `dir/`, `dir/**`, `**\/dir`. */
export declare function namesDirectory(entry: string, directory: string): boolean;
/** Strips `//` and `/* *\/` comments outside strings, for JSON with comments. */
export declare function stripComments(text: string): string;
/** What is read of a Biome configuration. */
export interface BiomeConfig {
    extends?: string | string[];
    files?: {
        includes?: string[];
        ignore?: string[];
    };
}
/** How the files a configuration extends are reached. */
export interface ExtendsIo {
    read: (file: string) => string;
    /** The file a package specifier names, resolved from the file that extends it. */
    resolve: (specifier: string, file: string) => string;
}
/**
 * A Biome configuration with what its `extends` files hold merged in. Biome
 * concatenates `files.includes` base first, so a negated entry a shared preset
 * holds skips the directory as surely as one of the app's own. A relative
 * specifier is a path from the configuration's directory; anything else is a
 * package export, resolved from the configuration the way Node resolves it.
 * `//` (the monorepo root) has no file of its own here and is left out.
 */
export declare function biomeExtends(config: BiomeConfig, file: string, { read, resolve }: ExtendsIo, seen?: Set<string>): BiomeConfig & {
    files: {
        includes: string[];
        ignore: string[];
    };
};
/** One tool whose configuration is read as text. What `parse` returns is what its own `expand` and `skips` take. */
export interface TextCheck {
    tool: string;
    files: string[];
    parse(text: string): unknown;
    /** The configuration with what it takes from elsewhere merged in. */
    expand?(config: unknown, file: string, io: ExtendsIo): unknown;
    skips(config: unknown, dir: string): boolean;
    fix(dir: string): string;
}
export declare const TEXT_CHECKS: TextCheck[];
/**
 * Whether oxlint's `patterns` ignore `file`, a path relative to the
 * configuration's directory: a pattern ignores a path when it matches the path
 * or one of its parent directories. A negated pattern (`!...`) matches
 * nothing here; the Expo preset holds none.
 */
export declare function oxlintIgnores(patterns: string[], file: string): boolean;
/**
 * Runs `code` in a child node in `root` and returns what it printed, as JSON.
 * Coverage collection is off in the child: what it loads is the repository's
 * configuration, not this package.
 */
export declare function evaluate(code: string, args: string[], root: string): unknown;
/** What is read of one Jest project. */
export interface JestProject {
    displayName?: string | {
        name: string;
    };
    testMatch?: string[];
    testPathIgnorePatterns?: string[];
    modulePathIgnorePatterns?: string[];
    coveragePathIgnorePatterns?: string[];
}
/** A Jest configuration: its projects (one given as a path is not read), or itself the only one. */
export interface JestConfig extends JestProject {
    projects?: (string | JestProject)[];
}
/** Where Jest would still walk into `dir`, one line each, for a loaded configuration. */
export declare function jestProblems(config: JestConfig, root: string, dir: string, worktrees: string): string[];
/** Metro's `resolver.blockList`, each pattern as its source and flags. */
export type BlockList = [source: string, flags: string][];
/** Where Metro's blockList misses `dir` or blocks too much, one line each. */
export declare function metroProblems(blockList: BlockList, root: string, dir: string, stack?: Stack): string[];
/** The zizmor calls among `git grep` lines (`file:line:text`) that do not pass --config. */
export declare function zizmorProblems(lines: string[]): string[];
/**
 * Every line of a tracked file, less markdown, that calls zizmor with an
 * option, as `file:line:text`. git grep rather than reading each file: it skips
 * binaries, and it exits 1 for "no match", which is not a failure.
 */
export declare function zizmorCalls(root: string, env?: NodeJS.ProcessEnv): string[];
/** What `main` touches outside itself. */
export interface IgnoredDirectoriesIo extends ExtendsIo {
    log: (line: string) => unknown;
    error: (line: string) => unknown;
    cwd: string;
    exists: (file: string) => boolean;
    /** The lines of the tracked files that call zizmor. */
    grep: (root: string) => string[];
    /** Runs code in a child process and returns what it printed, parsed. */
    run: (code: string, args: string[], root: string) => unknown;
    stackOf: (root: string, input: Options['stack']) => Stack;
}
/** Command-line entry; returns the exit code. */
export declare function main(argv?: string[], { log, error, cwd, read, exists, grep, run, resolve, stackOf, }?: Partial<IgnoredDirectoriesIo>): number;
