#!/usr/bin/env node
import { type Report, type RunRef } from '../lib/trace-run.mts';
/** As much of spawnSync's result as is read. */
export interface GhResult {
    error?: NodeJS.ErrnoException;
    status: number | null;
    stdout: string;
    stderr?: string;
}
/** Runs `gh` with these arguments. */
export type Gh = (args: string[]) => GhResult;
/** What main runs, reads and writes, each defaulting to the real one. */
export interface TraceIo {
    gh?: Gh;
    now?: () => number;
    writeFile?: (file: string, text: string) => void;
    stdout?: {
        write(text: string): unknown;
    };
    stderr?: {
        write(text: string): unknown;
    };
}
/** Runs `gh` with `args` and returns spawnSync's result; a job log can be large, hence the buffer. */
export declare function runGh(args: string[], command?: string): GhResult;
/** What `gh` printed, or a TraceError that says why there is nothing: gh missing, or gh failing with its own message. */
export declare function ghText(gh: Gh, args: string[]): string;
/** Every JSON value `gh` printed, at least one. */
export declare function ghJson(gh: Gh, args: string[]): unknown[];
/**
 * The gh flag that lets `gh api` print a body holding terminal escape
 * sequences: a job log has colour codes, and a recent gh refuses to print one
 * without it. The log is only parsed, never printed, and lib/trace-run.mts
 * strips the sequences from what it keeps.
 */
export declare const ESCAPES_FLAG = "--allow-escape-sequences";
/** A job's log, through `gh api`; with ESCAPES_FLAG, or without it for a gh too old to know it. */
export declare function ghLog(gh: Gh, logPath: string): string;
/**
 * Fetches one run and its jobs (every page) and turns them into a report; with
 * `logs`, also each finished job's log, whose `trace:` lines go under their
 * steps. A log that cannot be read (expired, or the job has not finished) is a
 * warning, not a failure: the timings stand without it.
 */
export declare function loadRun(ref: RunRef, { gh, now, logs, warn }: {
    gh: Gh;
    now: number;
    logs?: boolean;
    warn: (line: string) => void;
}): Report;
/**
 * The whole program, returning its exit code. `gh`, the clock, the file writer
 * and both output streams arrive through the second argument, so the tests run
 * every path in-process against recorded answers; the defaults are the real ones.
 */
export declare function main(argv: string[], { gh, now, writeFile, stdout, stderr, }?: TraceIo): number;
