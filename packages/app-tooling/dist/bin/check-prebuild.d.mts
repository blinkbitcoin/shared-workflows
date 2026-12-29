#!/usr/bin/env node
import { cpSync, symlinkSync } from 'node:fs';
import { type PrebuildAssertion } from '../lib/config.mts';
/** What a copy of the app leaves out: dependencies and generated projects (linked or rebuilt), other checkouts, build output. */
export declare const DEFAULT_EXCLUDE: string[];
/** Whether the repository-relative `relative` is one of `exclude` or lies under it. */
export declare const isExcluded: (relative: string, exclude: string[]) => boolean;
/** One failing assertion as a line: its own message when it has one, else what was found. */
export declare const describeFailure: (assertion: Pick<PrebuildAssertion, 'message'>, found: string) => string;
/**
 * The failures among a scenario's assertions, against the generated project in
 * `directory`: a line each, empty when everything holds.
 */
export declare function failures(directory: string, assertions: PrebuildAssertion[], { read, glob, }?: {
    read?: (file: string) => string;
    glob?: (root: string, pattern: string) => string[];
}): string[];
/** Copies the app into `sandbox` without what `exclude` names, and links its node_modules. */
export declare function copyApp(root: string, sandbox: string, exclude: string[], { copy, link, has, }?: {
    copy?: typeof cpSync;
    link?: typeof symlinkSync;
    has?: (file: string) => boolean;
}): void;
/** Command-line entry; returns the exit code. */
export declare function main(argv?: string[], { cwd, env, log, error, read, makeSandbox, copy, run, check, remove, }?: {
    cwd?: string;
    env?: NodeJS.ProcessEnv;
    log?: (line: string) => void;
    error?: (line: string) => void;
    read?: (file: string) => string | null;
    makeSandbox?: (name: string) => string;
    copy?: (root: string, sandbox: string, exclude: string[]) => void;
    run?: (command: string, args: string[], options: {
        cwd: string;
        env: NodeJS.ProcessEnv;
    }) => {
        status: number | null;
        error?: Error;
    };
    check?: (directory: string, assertions: PrebuildAssertion[]) => string[];
    remove?: (directory: string) => void;
}): number;
