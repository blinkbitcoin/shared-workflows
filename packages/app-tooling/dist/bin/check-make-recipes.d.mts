#!/usr/bin/env node
/** One line of a rule's recipe, without its leading tab. */
export interface RecipeLine {
    line: number;
    text: string;
}
/** A rule of a Makefile: its first target, where it starts and what it runs. */
export interface Rule {
    target: string;
    line: number;
    recipe: RecipeLine[];
}
/** The rules of a Makefile and of what it includes, and the includes that are not there. */
export interface CollectedRules {
    rules: (Rule & {
        file: string;
    })[];
    missing: string[];
}
/** The arguments, parsed. */
export interface Options {
    root: string;
    allowed: Map<string, string>;
}
/**
 * Every rule in `text` with its recipe lines, as `{ target, line, recipe }`
 * (`line` is where the rule starts; `recipe` is `[{ line, text }]`), and the
 * paths of its `include` lines that name a plain file.
 */
export declare function parseMakefile(text: string): {
    rules: Rule[];
    includes: string[];
};
/** Why a rule's recipe is not a single call, or null when it is. */
export declare function recipeProblem({ recipe }: Pick<Rule, 'recipe'>): string | null;
/** `--root DIR` and each `--allow TARGET=REASON`, as `{ root, allowed }`. */
export declare function parseArgs(argv: string[], cwd: string): Options;
/**
 * Every rule of the Makefile at `file` and of what it includes, each with the
 * file it is in. An include resolves against `root`, the directory make runs
 * in, as make itself resolves it. A missing include is reported, not skipped: a
 * fragment that is not there is a fragment nobody checked.
 */
export declare function collectRules(file: string, read: (file: string) => string | null, root?: string, seen?: Set<string>): CollectedRules;
/** What `main` reads and writes, each replaceable in a test. */
export interface MakeRecipesIo {
    log?: (line: string) => void;
    error?: (line: string) => void;
    cwd?: string;
    read?: (file: string) => string | null;
}
/** Command-line entry; returns the exit code. */
export declare function main(argv?: string[], { log, error, cwd, read }?: MakeRecipesIo): number;
