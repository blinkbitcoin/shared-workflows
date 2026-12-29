#!/usr/bin/env node
/** A glob as a regular expression over a whole relative path: `**`, `*`, `?` and `{a,b}`. */
export declare function globToRegExp(glob: any): RegExp;
/**
 * The arguments, as `{ root, sources: [{ glob, match, suffixes }], excludes,
 * mirrors: [{ from, to }] }`. A list no flag filled is empty, and the
 * configuration file then decides it.
 */
export declare function parseArgs(argv: any, cwd: any): {
    root: any;
    sources: {
        glob: any;
        match: RegExp;
        suffixes: any;
    }[];
    excludes: any[];
    mirrors: {
        from: any;
        to: any;
    }[];
};
/**
 * The rules of a `testSiblings` section, in the shape parseArgs returns, or a
 * ConfigError naming what is wrong. The same rules hold as for the flags: a
 * suffix starts with a dot, a mirror is two directories, and an exclude naming
 * one file is refused.
 */
export declare function configRules(section: any): {
    sources: {
        glob: string;
        match: RegExp;
        suffixes: unknown;
    }[];
    excludes: any[];
    mirrors: {
        from: string;
        to: unknown;
    }[];
};
/** Each field from the flags when any flag set it, and from the configuration file otherwise. */
export declare function resolveRules(flags: any, fromFile: any): {
    root: any;
    sources: any;
    excludes: any;
    mirrors: any;
};
/** The --source rule a file is a source under, or null when it is out of scope. */
export declare function sourceRule(file: any, { sources, excludes }: {
    excludes: any;
    sources: any;
}): any;
/** The paths a source file's own test may take. */
export declare function siblingsOf(file: any, rule: any, mirrors: any): any;
/** Every problem in `files` under `options`, one line each; empty when the tree holds the rule. */
export declare function problems(files: any, options: any): {
    sources: number;
    found: string[];
};
declare const readOrNull: (file: any) => string | null;
declare const gitFiles: (root: any) => string[];
/** Command-line entry; returns the exit code. */
export declare function main(argv?: string[], { log, error, cwd, listFiles, read }?: {
    cwd?: string | undefined;
    error?: ((...data: any[]) => void) | undefined;
    listFiles?: typeof gitFiles | undefined;
    log?: ((...data: any[]) => void) | undefined;
    read?: typeof readOrNull | undefined;
}): 0 | 1 | 2;
export {};
