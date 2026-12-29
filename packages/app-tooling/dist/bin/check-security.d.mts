#!/usr/bin/env node
export declare const SCAN: string;
/** Command-line entry; returns the exit code. */
export declare function main(argv?: string[], { run, cwd, log, }?: {
    run?: (command: string, args: string[], options: {
        cwd: string;
        stdio: 'inherit';
    }) => {
        status: number | null;
        error?: Error;
    };
    cwd?: string;
    log?: (line: string) => void;
}): number;
