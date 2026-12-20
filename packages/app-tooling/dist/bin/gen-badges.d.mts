#!/usr/bin/env node
/** What to do about the coverage badge, given the Unit job's result. */
export declare function coverageModeFor(unitResult: any): "failing" | "measure" | "skip";
/** Render every badge the environment asks for; returns the file names written. */
export declare function renderBadges(env?: NodeJS.ProcessEnv): string[];
/** A file's trimmed text, or '' when it is not there. */
declare const readOrEmpty: (file: any) => string;
/** The environment a laptop run renders from: the defaults --local stands for. */
export declare function localEnvironment(env?: NodeJS.ProcessEnv, read?: typeof readOrEmpty): {
    BADGE_UNIT: string;
    BADGE_E2E: string;
    BADGE_SECURITY: string;
};
/** Command-line entry; returns the exit code. */
export declare function main(argv?: string[], env?: NodeJS.ProcessEnv, { log, error }?: {
    error?: ((...data: any[]) => void) | undefined;
    log?: ((...data: any[]) => void) | undefined;
}): 0 | 1;
export {};
