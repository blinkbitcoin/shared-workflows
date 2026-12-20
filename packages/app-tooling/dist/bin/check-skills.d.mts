#!/usr/bin/env node
export declare const SKILLS_DIR = ".claude/skills";
export declare const SUITE = "tests/run.sh";
/** Each skill's suite under `root`, relative to it, in name order. */
export declare function findSkillSuites(root: any): string[];
export declare function parseArgs(argv: any, cwd: any): {
    root: any;
};
declare const bash: (suite: any, root: any) => number;
/** Command-line entry; returns the exit code. */
export declare function main(argv?: string[], { log, error, cwd, run }?: {
    cwd?: string | undefined;
    error?: ((...data: any[]) => void) | undefined;
    log?: ((...data: any[]) => void) | undefined;
    run?: typeof bash | undefined;
}): number;
export {};
