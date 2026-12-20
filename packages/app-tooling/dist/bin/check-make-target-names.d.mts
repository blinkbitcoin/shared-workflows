#!/usr/bin/env node
/** The `##`-documented targets of a Makefile, the ones `make help` lists. */
export declare function documentedTargets(makefile: any): any[];
/** The tools a `.mise.toml` pins: its [tools] keys, without a backend prefix. */
export declare function miseTools(toml: any): any;
/** The unscoped package names a package.json depends on. */
export declare function packageNames(pkg: any): string[];
/** `target (word)` for each target with a dash-separated word that is a tool's name. */
export declare function namedAfterTools(targets: any, tools: any, allowed: any): any;
/** `--root DIR`, each `--allow TARGET=REASON` and `--require-mise`, as `{ root, allowed, requireMise }`. */
export declare function parseArgs(argv: any, cwd: any): {
    root: any;
    allowed: Map<any, any>;
    requireMise: boolean;
};
declare const readOrNull: (file: any) => string | null;
/** Command-line entry; returns the exit code. */
export declare function main(argv?: string[], { log, error, cwd, read }?: {
    cwd?: string | undefined;
    error?: ((...data: any[]) => void) | undefined;
    log?: ((...data: any[]) => void) | undefined;
    read?: typeof readOrNull | undefined;
}): 0 | 1;
export {};
