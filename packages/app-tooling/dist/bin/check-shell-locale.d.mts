#!/usr/bin/env node
/** How the files are listed and read, each replaceable in a test. */
export interface ScanIo {
    list?: (root: string) => string[];
    read?: (file: string) => string | null;
}
/** How many shell files were read, and each locale prefix found in them. */
export interface Scan {
    scanned: number;
    offenders: string[];
}
/** The arguments, parsed. */
export interface Options {
    root: string;
    minFiles: number;
}
/** Every locale-prefix assignment in `text`, as `<line number>: <line>`. */
export declare function localePrefixes(text: string): string[];
/**
 * Whether a shell runs `file`: a script by extension or shebang, a Makefile's
 * recipes, a workflow's `run:` blocks (bash on the macOS runners too), or a
 * bats file.
 */
export declare function isShell(file: string, text: string): boolean;
/** `{ scanned, offenders }` over every tracked shell file under `root`. */
export declare function scan(root: string, { list, read }?: ScanIo): Scan;
/** `--root DIR` and `--min-files N`, as `{ root, minFiles }`. */
export declare function parseArgs(argv: string[], cwd: string): Options;
/** What `main` reads and writes, each replaceable in a test. */
export interface ShellLocaleIo extends ScanIo {
    log?: (line: string) => void;
    error?: (line: string) => void;
    cwd?: string;
}
/** Command-line entry; returns the exit code. */
export declare function main(argv?: string[], { log, error, cwd, list, read }?: ShellLocaleIo): number;
