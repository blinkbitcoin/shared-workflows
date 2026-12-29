#!/usr/bin/env node
/**
 * Every rule in `text` with its recipe lines, as `{ target, line, recipe }`
 * (`line` is where the rule starts; `recipe` is `[{ line, text }]`), and the
 * paths of its `include` lines that name a plain file.
 */
export declare function parseMakefile(text: any): {
    rules: {
        target: string | undefined;
        line: any;
        recipe: never[];
    }[];
    includes: string[];
};
/** Why a rule's recipe is not a single call, or null when it is. */
export declare function recipeProblem({ recipe }: {
    recipe: any;
}): string | null;
/** `--root DIR` and each `--allow TARGET=REASON`, as `{ root, allowed }`. */
export declare function parseArgs(argv: any, cwd: any): {
    root: any;
    allowed: Map<any, any>;
};
declare const readOrNull: (file: any) => string | null;
/**
 * Every rule of the Makefile at `file` and of what it includes, each with the
 * file it is in. An include resolves against `root`, the directory make runs
 * in, as make itself resolves it. A missing include is reported, not skipped: a
 * fragment that is not there is a fragment nobody checked.
 */
export declare function collectRules(file: any, read: any, root?: string, seen?: Set<unknown>): {
    rules: never[];
    missing: any[];
} | {
    rules: {
        target: string | undefined;
        line: any;
        recipe: never[];
        file: any;
    }[];
    missing: never[];
};
/** Command-line entry; returns the exit code. */
export declare function main(argv?: string[], { log, error, cwd, read }?: {
    cwd?: string | undefined;
    error?: ((...data: any[]) => void) | undefined;
    log?: ((...data: any[]) => void) | undefined;
    read?: typeof readOrNull | undefined;
}): 0 | 1;
export {};
