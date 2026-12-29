#!/usr/bin/env node
/** Every locale-prefix assignment in `text`, as `<line number>: <line>`. */
export declare function localePrefixes(text: any): any[];
/**
 * Whether a shell runs `file`: a script by extension or shebang, a Makefile's
 * recipes, a workflow's `run:` blocks (bash on the macOS runners too), or a
 * bats file.
 */
export declare function isShell(file: any, text: any): boolean;
/** The files git tracks under `root`. */
declare function trackedFiles(root: any): string[];
/** A file's text, or null for one that cannot be read (gone, a submodule entry). */
declare function readText(file: any): string | null;
/** `{ scanned, offenders }` over every tracked shell file under `root`. */
export declare function scan(root: any, { list, read }?: {
    list?: typeof trackedFiles | undefined;
    read?: typeof readText | undefined;
}): {
    scanned: number;
    offenders: string[];
};
/** `--root DIR` and `--min-files N`, as `{ root, minFiles }`. */
export declare function parseArgs(argv: any, cwd: any): {
    root: any;
    minFiles: number;
};
/**
 * Command-line entry; returns the exit code.
 * The options are typed here because TypeScript 7.1 leaves an option without a
 * default out of the declaration it writes for a JavaScript function.
 *
 * @param {string[]} [argv]
 * @param {{ log?: (...data: any[]) => void, error?: (...data: any[]) => void, cwd?: string, list?: any, read?: any }} [options]
 */
export declare function main(argv?: string[], { log, error, cwd, list, read }?: {
    cwd?: string | undefined;
    error?: ((...data: any[]) => void) | undefined;
    log?: ((...data: any[]) => void) | undefined;
}): 0 | 1;
export {};
