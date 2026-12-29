#!/usr/bin/env node
import { type FetchLike } from './llm.mts';
import { type SarifFinding, type SarifReport } from './security-sarif.mts';
export declare const DEFAULT_PROMPT_FILE: string;
export declare const PROMPT_FILE = "security-review.prompt.md";
export declare const SEVERITIES: string[];
export declare const EXCLUDED: string[];
/** Runs git with these arguments and returns its trimmed output. */
export type Git = (args: string[]) => string;
/** A commit to diff against, or why there is none. */
export type Base = {
    base: string;
    reason?: undefined;
} | {
    base?: undefined;
    reason: string;
};
/** One file's part of a unified diff. */
export interface FileDiff {
    file: string;
    text: string;
}
/** A model's answer, checked: its findings, or why it was rejected. */
export type ReviewResult = {
    findings: SarifFinding[];
    error?: undefined;
} | {
    error: string;
    findings?: undefined;
};
/** What a review reaches outside itself through. */
export interface ReviewOptions {
    env?: NodeJS.ProcessEnv;
    run?: Git;
    fetchImpl?: FetchLike;
    read?: (file: string, encoding: 'utf8') => string;
    exists?: (file: string) => boolean;
}
/** The commit to diff against, or null with the reason there is none. */
export declare const resolveBase: (env: NodeJS.ProcessEnv, run?: Git) => Base;
/** A unified diff split into one entry per file. */
export declare const splitDiff: (diff: string) => FileDiff[];
/** As many whole files as fit in `maxBytes`, and the names of those that did not. */
export declare const fitDiff: (files: readonly FileDiff[], maxBytes: number) => {
    kept: FileDiff[];
    dropped: string[];
};
/**
 * The model's answer as findings, or an error naming why it was rejected. One
 * bad finding rejects the whole answer: a response that invents a file or a
 * line once has told us it is not reading the diff, and its other claims are
 * no better.
 */
export declare const validateReview: (raw: string, files: ReadonlySet<string>) => ReviewResult;
/** The system prompt: the package's, then the repository's addendum after a blank line. */
export declare const composePrompt: (base: unknown, addendum: unknown) => string;
/** The user turn: the files under review, then their diff. */
export declare const buildUserPrompt: (kept: readonly FileDiff[], base: string) => string;
/** The whole review; always returns a SARIF document. */
export declare function review({ env, run, fetchImpl, read, exists, }?: ReviewOptions): Promise<SarifReport>;
/** Command-line entry; returns the exit code. */
export declare function main({ log, error, ...options }?: ReviewOptions & {
    log?: (line: string) => void;
    error?: (line: string) => void;
}): Promise<number>;
