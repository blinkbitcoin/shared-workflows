#!/usr/bin/env node
/** Command-line entry; returns the exit code. */
export declare function main(argv?: string[], { cwd, log, error, run, exists, copy, }?: {
    cwd?: string;
    log?: (line: string) => void;
    error?: (line: string) => void;
    run?: (command: string, args: string[], options: {
        cwd: string;
    }) => {
        status: number | null;
        error?: Error;
    };
    exists?: (file: string) => boolean;
    copy?: (from: string, to: string) => unknown;
}): number;
