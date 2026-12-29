#!/usr/bin/env node
import { type StdioOptions } from 'node:child_process';
/** The arguments, with the `docs` section filled in where no flag was given. */
export interface Options {
    root: string;
    architecture: string[];
    docs: string;
    agents: string;
    defaultBranch: string;
    allowTargetNames: string[];
}
/** What a git run answered; a git that cannot start has a null status. */
export interface GitResult {
    status: number | null;
    stdout: string;
}
/** Where a program or git runs. */
export interface RunOptions {
    cwd: string;
    env: NodeJS.ProcessEnv;
    stdio?: StdioOptions;
}
/** What the advisory reads: the environment, git, and a file at a commit and now. */
export interface FreshnessIo {
    env: NodeJS.ProcessEnv;
    git: (args: string[]) => GitResult;
    readAt: (ref: string, file: string) => object | null | undefined;
    readNow: (file: string) => object | null | undefined;
}
/** The arguments, as `{ root, architecture, docs, agents, defaultBranch, allowTargetNames }`. */
export declare function parseArgs(argv: string[], cwd: string): Options;
/**
 * The options with the `docs` section of the configuration file under each
 * field no flag set, or a ConfigError naming what is wrong with the section.
 */
export declare function withConfig(options: Options, section: Record<string, unknown> | null): Options;
/**
 * git in `cwd`, as `{ status, stdout }`. A git that cannot start has a null
 * status, which every caller reads as a failure before it reads the output.
 */
export declare function runGit(args: string[], { cwd, env }: RunOptions): GitResult;
/** One of this package's programs, run in `cwd` with its output passed through; returns its exit status. */
export declare function runProgram(name: string, args: string[], { cwd, env, stdio }: RunOptions): number | null;
/**
 * The advisory: what it says, one line each (empty when there is nothing to
 * say). `git(args)` runs git in the repository.
 */
export declare function freshness({ architecture, docs, defaultBranch }: Pick<Options, 'architecture' | 'docs' | 'defaultBranch'>, { env, git, readAt, readNow }: FreshnessIo): string[];
/**
 * Where the command table in `agents` and the Makefile disagree, one line each;
 * a target in `shared` needs no row.
 */
export declare function tableProblems(makefile: string, agents: string, agentsName: string, shared?: Set<string>): string[];
/** What `main` reads, writes and runs, each replaceable in a test. */
export interface DocsIo {
    log?: (line: string) => void;
    error?: (line: string) => void;
    cwd?: string;
    env?: NodeJS.ProcessEnv;
    read?: (file: string) => string | null;
    git?: (args: string[], options: RunOptions) => GitResult;
    program?: (name: string, args: string[], options: RunOptions) => number | null;
}
/** Command-line entry; returns the exit code. */
export declare function main(argv?: string[], { log, error, cwd, env, read, git, program, }?: DocsIo): number;
