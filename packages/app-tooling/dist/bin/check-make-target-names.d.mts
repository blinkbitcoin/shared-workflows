#!/usr/bin/env node
/** What this reads of a `package.json`. */
export interface PackageJson {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
}
/** The arguments, parsed. */
export interface Options {
    root: string;
    allowed: Map<string, string>;
    requireMise: boolean;
}
/** The `##`-documented targets of a Makefile, the ones `make help` lists. */
export declare function documentedTargets(makefile: string): string[];
/** The tools a `.mise.toml` pins: its [tools] keys, without a backend prefix. */
export declare function miseTools(toml: string): string[];
/** The unscoped package names a package.json depends on. */
export declare function packageNames(pkg: PackageJson): string[];
/** `target (word)` for each target with a dash-separated word that is a tool's name. */
export declare function namedAfterTools(targets: string[], tools: string[], allowed: {
    has(target: string): boolean;
}): string[];
/** `--root DIR`, each `--allow TARGET=REASON` and `--require-mise`, as `{ root, allowed, requireMise }`. */
export declare function parseArgs(argv: string[], cwd: string): Options;
/** What `main` reads and writes, each replaceable in a test. */
export interface MakeTargetNamesIo {
    log?: (line: string) => void;
    error?: (line: string) => void;
    cwd?: string;
    read?: (file: string) => string | null;
}
/** Command-line entry; returns the exit code. */
export declare function main(argv?: string[], { log, error, cwd, read }?: MakeTargetNamesIo): number;
