#!/usr/bin/env node
/** A `--group`: the filename prefix, and what its workflows display as, when they must. */
export interface Group {
    prefix: string;
    display: string | null;
}
/** A file in the workflow directory, with its text. */
export interface Workflow {
    file: string;
    text: string;
}
/** The arguments, parsed. */
export interface Options {
    root: string;
    groups: Group[];
    minFiles: number;
}
/** The top-level `name:` of a workflow file, unquoted, or null when it has none. */
export declare function displayName(text: string): string | null;
/** Each `--group PREFIX[=DISPLAY]`, `--root DIR` and `--min-files N`, as `{ root, groups, minFiles }`. */
export declare function parseArgs(argv: string[], cwd: string): Options;
/** Why each workflow does not fit a group, one sentence per file. */
export declare function problems(workflows: Workflow[], groups: Group[]): string[];
/** What `main` reads and writes, each replaceable in a test. */
export interface WorkflowNamesIo {
    log?: (line: string) => void;
    error?: (line: string) => void;
    cwd?: string;
    read?: (dir: string) => Workflow[];
}
/** Command-line entry; returns the exit code. */
export declare function main(argv?: string[], { log, error, cwd, read }?: WorkflowNamesIo): number;
