#!/usr/bin/env node
/** The arguments, as `{ directory }`. */
export declare function parseArgs(argv: string[]): {
    directory: string;
};
/** The Ruby files under `directory` to syntax-check, relative to `root`, in order. */
export declare function rubyFiles(root: string, directory: string): string[];
/** Command-line entry; returns the exit code. */
export declare function main(argv?: string[], { log, error, cwd, run, skills, exists, }?: {
    log?: (line: string) => void;
    error?: (line: string) => void;
    cwd?: string;
    run?: (command: string, args: string[], env: Record<string, string>) => number;
    skills?: (argv: string[], options: {
        cwd: string;
    }) => number;
    exists?: (file: string) => boolean;
}): number;
