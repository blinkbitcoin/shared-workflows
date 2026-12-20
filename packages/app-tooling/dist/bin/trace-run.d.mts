#!/usr/bin/env node
import { writeFileSync } from 'node:fs';
/** Runs `gh` with `args` and returns spawnSync's result; a job log can be large, hence the buffer. */
export declare function runGh(args: any, command?: string): import("node:child_process").SpawnSyncReturns<string>;
/** What `gh` printed, or a TraceError that says why there is nothing: gh missing, or gh failing with its own message. */
export declare function ghText(gh: any, args: any): any;
/** Every JSON value `gh` printed, at least one. */
export declare function ghJson(gh: any, args: any): any[];
/**
 * The gh flag that lets `gh api` print a body holding terminal escape
 * sequences: a job log has colour codes, and a recent gh refuses to print one
 * without it. The log is only parsed, never printed, and lib/trace-run.mjs
 * strips the sequences from what it keeps.
 */
export declare const ESCAPES_FLAG = "--allow-escape-sequences";
/** A job's log, through `gh api`; with ESCAPES_FLAG, or without it for a gh too old to know it. */
export declare function ghLog(gh: any, logPath: any): any;
/**
 * Fetches one run and its jobs (every page) and turns them into a report; with
 * `logs`, also each finished job's log, whose `trace:` lines go under their
 * steps. A log that cannot be read (expired, or the job has not finished) is a
 * warning, not a failure: the timings stand without it.
 */
export declare function loadRun(ref: any, { gh, now, logs, warn }: {
    gh: any;
    logs?: boolean | undefined;
    now: any;
    warn: any;
}): {
    run: {
        id: any;
        name: any;
        repository: any;
        attempt: any;
        url: any;
        sha: any;
        workflow: any;
    };
    start: number | null;
    running: any;
    wall_s: number | null;
    jobs: any;
    critical_path: any[];
};
/**
 * The whole program, returning its exit code. `gh`, the clock, the file writer
 * and both output streams arrive through the second argument, so the tests run
 * every path in-process against recorded answers; the defaults are the real ones.
 */
export declare function main(argv: any, { gh, now, writeFile, stdout, stderr }?: {
    gh?: typeof runGh | undefined;
    now?: (() => number) | undefined;
    stderr?: (NodeJS.WriteStream & {
        fd: 2;
    }) | undefined;
    stdout?: (NodeJS.WriteStream & {
        fd: 1;
    }) | undefined;
    writeFile?: typeof writeFileSync | undefined;
}): 0 | 1 | 2;
