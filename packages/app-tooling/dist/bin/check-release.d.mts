#!/usr/bin/env node
import { existsSync } from 'node:fs';
import { main as checkSkills } from './check-skills.mjs';
/** The arguments, as `{ directory }`. */
export declare function parseArgs(argv: any): {
    directory: string;
};
/** The Ruby files under `directory` to syntax-check, relative to `root`, in order. */
export declare function rubyFiles(root: any, directory: any): string[];
declare const spawn: (command: any, args: any, env: any) => number;
/** Command-line entry; returns the exit code. */
export declare function main(argv?: string[], { log, error, cwd, run, skills, exists }?: {
    cwd?: string | undefined;
    error?: ((...data: any[]) => void) | undefined;
    exists?: typeof existsSync | undefined;
    log?: ((...data: any[]) => void) | undefined;
    run?: typeof spawn | undefined;
    skills?: typeof checkSkills | undefined;
}): number;
export {};
