#!/usr/bin/env node
/** What main reads and writes, each defaulting to the process. */
export interface PortsIo {
    env?: Record<string, string | undefined>;
    cwd?: string;
    log?: (line: string) => void;
    error?: (line: string) => void;
    read?: (file: string) => string | null;
}
/** Command-line entry; returns the exit code. */
export declare function main(argv?: string[], { env, cwd, log, error, read, }?: PortsIo): number;
