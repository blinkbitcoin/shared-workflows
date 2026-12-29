#!/usr/bin/env node
/** What to do about the coverage badge, given the Unit job's result. */
export declare function coverageModeFor(unitResult: string): 'measure' | 'failing' | 'skip';
/** Render every badge the environment asks for; returns the file names written. */
export declare function renderBadges(env?: NodeJS.ProcessEnv): string[];
/** The environment a laptop run renders from: the defaults --local stands for. */
export declare function localEnvironment(env?: NodeJS.ProcessEnv, read?: (file: string) => string): NodeJS.ProcessEnv;
/** Command-line entry; returns the exit code. */
export declare function main(argv?: string[], env?: NodeJS.ProcessEnv, { log, error }?: {
    log?: (line: string) => void;
    error?: (line: string) => void;
}): number;
