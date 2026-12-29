#!/usr/bin/env node
export declare const SKILLS_DIR = ".claude/skills";
export declare const SUITE = "tests/run.sh";
/** Each skill's suite under `root`, relative to it, in name order. */
export declare function findSkillSuites(root: string): string[];
export declare function parseArgs(argv: string[], cwd: string): {
    root: string;
};
/** What `main` reads and writes, each replaceable in a test; `run` returns a suite's exit status. */
export interface SkillsIo {
    log?: (line: string) => void;
    error?: (line: string) => void;
    cwd?: string;
    run?: (suite: string, root: string) => number;
}
/** Command-line entry; returns the exit code. */
export declare function main(argv?: string[], { log, error, cwd, run }?: SkillsIo): number;
