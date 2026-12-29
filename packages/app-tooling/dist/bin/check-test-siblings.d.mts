#!/usr/bin/env node
/** One `--source`: the glob of source files and the suffixes a test of one may end in. */
export interface SourceRule {
    glob: string;
    match: RegExp;
    suffixes: string[];
}
/** One `--mirror`: the tests of the files under `from` live under `to`. */
export interface Mirror {
    from: string;
    to: string;
}
/** What the check holds a repository to. */
export interface Rules {
    sources: SourceRule[];
    excludes: string[];
    mirrors: Mirror[];
}
/** The rules and the repository they apply to. */
export interface Options extends Rules {
    root: string;
}
/** A glob as a regular expression over a whole relative path: `**`, `*`, `?` and `{a,b}`. */
export declare function globToRegExp(glob: string): RegExp;
/**
 * The arguments, as `{ root, sources: [{ glob, match, suffixes }], excludes,
 * mirrors: [{ from, to }] }`. A list no flag filled is empty, and the
 * configuration file then decides it.
 */
export declare function parseArgs(argv: string[], cwd: string): Options;
/**
 * The rules of a `testSiblings` section, in the shape parseArgs returns, or a
 * ConfigError naming what is wrong. The same rules hold as for the flags: a
 * suffix starts with a dot, a mirror is two directories, and an exclude naming
 * one file is refused.
 */
export declare function configRules(section: Record<string, unknown>): Rules;
/** Each field from the flags when any flag set it, and from the configuration file otherwise. */
export declare function resolveRules(flags: Options, fromFile: Rules | null): Options;
/** The --source rule a file is a source under, or null when it is out of scope. */
export declare function sourceRule(file: string, { sources, excludes }: Pick<Rules, 'sources' | 'excludes'>): SourceRule | null;
/** The paths a source file's own test may take. */
export declare function siblingsOf(file: string, rule: Pick<SourceRule, 'suffixes'>, mirrors: Mirror[]): string[];
/** Every problem in `files` under `options`, one line each; empty when the tree holds the rule. */
export declare function problems(files: string[], options: Rules): {
    sources: number;
    found: string[];
};
/** Command-line entry; returns the exit code. */
/** What `main` reads and writes, each replaceable in a test. */
export interface TestSiblingsIo {
    log?: (line: string) => void;
    error?: (line: string) => void;
    cwd?: string;
    listFiles?: (root: string) => string[];
    read?: (file: string) => string | null;
}
export declare function main(argv?: string[], { log, error, cwd, listFiles, read, }?: TestSiblingsIo): number;
