#!/usr/bin/env node
/** The arguments, as `{ root, architecture, docs, agents, defaultBranch, allowTargetNames }`. */
export declare function parseArgs(argv: any, cwd: any): {
    root: any;
    architecture: never[];
    docs: string;
    agents: string;
    defaultBranch: string;
    allowTargetNames: never[];
};
/**
 * The options with the `docs` section of the configuration file under each
 * field no flag set, or a ConfigError naming what is wrong with the section.
 */
export declare function withConfig(options: any, section: any): any;
/**
 * git in `cwd`, as `{ status, stdout }`. A git that cannot start has a null
 * status, which every caller reads as a failure before it reads the output.
 */
export declare function runGit(args: any, { cwd, env }: {
    cwd: any;
    env: any;
}): {
    status: number | null;
    stdout: string;
};
/** One of this package's programs, run in `cwd` with its output passed through; returns its exit status. */
export declare function runProgram(name: any, args: any, { cwd, env, stdio }: {
    cwd: any;
    env: any;
    stdio?: string | undefined;
}): number | null;
/**
 * The advisory: what it says, one line each (empty when there is nothing to
 * say). `git(args)` runs git in the repository.
 */
export declare function freshness({ architecture, docs, defaultBranch }: {
    architecture: any;
    defaultBranch: any;
    docs: any;
}, { env, git, readAt, readNow }: {
    env: any;
    git: any;
    readAt: any;
    readNow: any;
}): string[];
/**
 * Where the command table in `agents` and the Makefile disagree, one line each;
 * a target in `shared` needs no row.
 */
export declare function tableProblems(makefile: any, agents: any, agentsName: any, shared?: Set<unknown>): string[];
declare const readOrNull: (file: any) => string | null;
/** Command-line entry; returns the exit code. */
export declare function main(argv?: string[], { log, error, cwd, env, read, git, program, }?: {
    cwd?: string | undefined;
    env?: NodeJS.ProcessEnv | undefined;
    error?: ((...data: any[]) => void) | undefined;
    git?: typeof runGit | undefined;
    log?: ((...data: any[]) => void) | undefined;
    program?: typeof runProgram | undefined;
    read?: typeof readOrNull | undefined;
}): number;
export {};
