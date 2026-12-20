#!/usr/bin/env node
import { cpSync, existsSync, symlinkSync } from 'node:fs';
import { globFiles } from '../lib/glob-files.mjs';
/** What a copy of the app leaves out: dependencies and generated projects (linked or rebuilt), other checkouts, build output. */
export declare const DEFAULT_EXCLUDE: string[];
/** Whether the repository-relative `relative` is one of `exclude` or lies under it. */
export declare const isExcluded: (relative: any, exclude: any) => any;
/** One failing assertion as a line: its own message when it has one, else what was found. */
export declare const describeFailure: (assertion: any, found: any) => any;
/**
 * The failures among a scenario's assertions, against the generated project in
 * `directory`: a line each, empty when everything holds.
 */
export declare function failures(directory: any, assertions: any, { read, glob }?: {
    glob?: typeof globFiles | undefined;
    read?: ((file: any) => string) | undefined;
}): any[];
/** Copies the app into `sandbox` without what `exclude` names, and links its node_modules. */
export declare function copyApp(root: any, sandbox: any, exclude: any, { copy, link, has }?: {
    copy?: typeof cpSync | undefined;
    has?: typeof existsSync | undefined;
    link?: typeof symlinkSync | undefined;
}): void;
/** Command-line entry; returns the exit code. */
export declare function main(argv?: string[], { cwd, env, log, error, read, makeSandbox, copy, run, check, remove, }?: {
    check?: typeof failures | undefined;
    copy?: typeof copyApp | undefined;
    cwd?: string | undefined;
    env?: NodeJS.ProcessEnv | undefined;
    error?: ((...data: any[]) => void) | undefined;
    log?: ((...data: any[]) => void) | undefined;
    makeSandbox?: ((name: any) => string) | undefined;
    read?: ((file: any) => string | null) | undefined;
    remove?: ((directory: any) => void) | undefined;
    run?: ((command: any, args: any, options: any) => import("node:child_process").SpawnSyncReturns<string>) | undefined;
}): 0 | 1 | 2;
