#!/usr/bin/env node
/** The top-level `name:` of a workflow file, unquoted, or null when it has none. */
export declare function displayName(text: any): any;
/** Each `--group PREFIX[=DISPLAY]`, `--root DIR` and `--min-files N`, as `{ root, groups, minFiles }`. */
export declare function parseArgs(argv: any, cwd: any): {
    root: any;
    groups: {
        prefix: string | undefined;
        display: string | null;
    }[];
    minFiles: number;
};
/** Why each workflow does not fit a group, one sentence per file. */
export declare function problems(workflows: any, groups: any): string[];
/** Every file in a workflow directory, with its text. */
declare function readWorkflows(dir: any): {
    file: string;
    text: string;
}[];
/** Command-line entry; returns the exit code. */
export declare function main(argv?: string[], { log, error, cwd, read }?: {
    cwd?: string | undefined;
    error?: ((...data: any[]) => void) | undefined;
    log?: ((...data: any[]) => void) | undefined;
    read?: typeof readWorkflows | undefined;
}): 0 | 1;
export {};
