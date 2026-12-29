#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';
export declare const DEFAULT_PROMPT_FILE: string;
export declare const PROMPT_FILE = "security-review.prompt.md";
export declare const SEVERITIES: string[];
export declare const EXCLUDED: string[];
declare const git: (args: any) => string;
/** The commit to diff against, or null with the reason there is none. */
export declare const resolveBase: (env: any, run?: typeof git) => {
    base: any;
    reason?: undefined;
} | {
    base?: undefined;
    reason: string;
};
/** A unified diff split into one entry per file. */
export declare const splitDiff: (diff: any) => any;
/** As many whole files as fit in `maxBytes`, and the names of those that did not. */
export declare const fitDiff: (files: any, maxBytes: any) => {
    kept: any[];
    dropped: any[];
};
/**
 * The model's answer as findings, or an error naming why it was rejected. One
 * bad finding rejects the whole answer: a response that invents a file or a
 * line once has told us it is not reading the diff, and its other claims are
 * no better.
 */
export declare const validateReview: (raw: any, files: any) => {
    error: string;
    findings?: undefined;
} | {
    error?: undefined;
    findings: {
        ruleId: string;
        file: any;
        line: any;
        severity: any;
        message: string;
    }[];
};
/** The system prompt: the package's, then the repository's addendum after a blank line. */
export declare const composePrompt: (base: any, addendum: any) => string;
/** The user turn: the files under review, then their diff. */
export declare const buildUserPrompt: (kept: any, base: any) => string;
/**
 * The whole review; always returns a SARIF document.
 * The options are typed here because TypeScript 7.1 leaves an option without a
 * default out of the declaration it writes for a JavaScript function.
 *
 * @param {{ env?: NodeJS.ProcessEnv, run?: typeof git, fetchImpl?: any, read?: typeof readFileSync, exists?: typeof existsSync }} [options]
 */
export declare function review({ env, run, fetchImpl, read, exists, }?: {
    env?: NodeJS.ProcessEnv | undefined;
    exists?: typeof existsSync | undefined;
    read?: typeof readFileSync | undefined;
    run?: typeof git | undefined;
}): Promise<{
    $schema: string;
    version: string;
    runs: any[];
}>;
/** Command-line entry; returns the exit code. */
export declare function main({ log, error, ...options }?: {
    error?: ((...data: any[]) => void) | undefined;
    log?: ((...data: any[]) => void) | undefined;
}): Promise<0 | 1>;
export {};
