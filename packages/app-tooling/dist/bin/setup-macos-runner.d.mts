#!/usr/bin/env node
export declare const REMOTE_SETUP: string;
/** Command-line entry; returns the exit code. */
export declare function main(argv?: string[], { run, env, log, }?: {
    run?: (command: string, args: string[], options: {
        stdio: 'inherit';
        env: NodeJS.ProcessEnv;
    }) => {
        status: number | null;
        signal?: NodeJS.Signals | null;
        error?: Error;
    };
    env?: NodeJS.ProcessEnv;
    log?: (line: string) => void;
}): number;
