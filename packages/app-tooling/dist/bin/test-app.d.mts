#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
export declare const SUITES_DIR: string;
export declare function parseArgs(argv: any, cwd: any): {
    root: any;
    only: any[];
    list: boolean;
};
/**
 * Each suite, in name order, with whether it runs and, when it does not, why.
 * `only` narrows the list to the suites it names; `skip` maps a suite to the
 * reason app-tooling.json gives for turning it off.
 */
export declare function plan({ suites, stack, exists, skip, only }: {
    exists: any;
    only?: never[] | undefined;
    skip?: {} | undefined;
    stack: any;
    suites: any;
}): ({
    name: string;
    run: boolean;
    reason: string;
    file?: undefined;
} | {
    reason?: undefined;
    name: string;
    run: boolean;
    file: string;
})[];
/**
 * `node --test` over the suite files, from the app root, with APP_ROOT set,
 * and the spec reporter whatever the terminal, so a log reads the same in CI
 * as on a laptop. NODE_TEST_CONTEXT is dropped: this may itself be running under node --test,
 * and a child that inherits it reports to that runner instead of printing.
 */
export declare function runSuites(files: any, appRoot: any, spawn?: typeof spawnSync): number;
/** Command-line entry; returns the exit code. */
export declare function main(argv?: string[], { log, error, cwd, io, suites, run }?: {
    cwd?: string | undefined;
    error?: ((...data: any[]) => void) | undefined;
    io?: {
        read(file: any): string | null;
        exists(file: any): boolean;
        isNonEmptyDir(dir: any): boolean;
        list(dir: any): string[];
        tracked(root: any, dir: any): boolean;
        append(file: any, text: any): void;
    } | undefined;
    log?: ((...data: any[]) => void) | undefined;
    run?: typeof runSuites | undefined;
    suites?: {
        fingerprint: {
            file: string;
            stacks: string[];
            needs: string[];
        };
        'store-notes': {
            file: string;
            stacks: string[];
            needs: string[];
        };
    } | undefined;
}): number;
