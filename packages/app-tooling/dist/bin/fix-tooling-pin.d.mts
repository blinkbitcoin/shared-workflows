#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
/** The consumer's workflow files, as `[{ name, text }]`. */
export declare function readCallers(root: any): {
    name: string;
    text: string;
}[];
/** `{ root }` from the arguments, or `{ error }`. */
export declare function parseArgs(argv: any, cwd: any): {
    root: any;
    error?: undefined;
} | {
    root?: undefined;
    error: string;
};
/** Command-line entry; returns the exit code. */
export declare function main(argv?: never[], { cwd, log, error, exec }?: {
    cwd?: string | undefined;
    error?: ((...data: any[]) => void) | undefined;
    exec?: typeof execFileSync | undefined;
    log?: ((...data: any[]) => void) | undefined;
}): 0 | 1 | 2;
