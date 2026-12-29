#!/usr/bin/env node
import { type SuiteDefinition } from '../suites/index.mts';
import { type ConsumerIo } from './check-contract.mts';
export declare const SUITES_DIR: string;
/** The command line, parsed. */
export interface TestAppArgs {
    root: string;
    only: string[];
    list: boolean;
}
/** A suite as it will be treated: run from its file, or skipped for a reason. */
export type SuiteStep = {
    name: string;
    run: true;
    file: string;
    reason?: undefined;
} | {
    name: string;
    run: false;
    reason: string;
    file?: undefined;
};
/** `spawnSync` as runSuites calls it. */
export type Spawn = (command: string, args: string[], options: {
    cwd: string;
    env: NodeJS.ProcessEnv;
    stdio: 'inherit';
}) => {
    status: number | null;
};
/** What main reads and writes, each replaceable in a test. */
export interface TestAppIo {
    log: (text: string) => unknown;
    error: (text: string) => unknown;
    cwd: string;
    io: ConsumerIo;
    suites: Record<string, SuiteDefinition>;
    run: (files: string[], appRoot: string) => number;
}
export declare function parseArgs(argv: string[], cwd: string): TestAppArgs;
/**
 * Each suite, in name order, with whether it runs and, when it does not, why.
 * `only` narrows the list to the suites it names; `skip` maps a suite to the
 * reason app-tooling.json gives for turning it off.
 */
export declare function plan({ suites, stack, exists, skip, only, }: {
    suites: Record<string, SuiteDefinition>;
    stack: string;
    exists: (file: string) => boolean;
    skip?: Record<string, string>;
    only?: string[];
}): SuiteStep[];
/**
 * `node --test` over the suite files, from the app root, with APP_ROOT set,
 * and the spec reporter whatever the terminal, so a log reads the same in CI
 * as on a laptop. NODE_TEST_CONTEXT is dropped: this may itself be running under node --test,
 * and a child that inherits it reports to that runner instead of printing.
 */
export declare function runSuites(files: string[], appRoot: string, spawn?: Spawn): number;
/** Command-line entry; returns the exit code. */
export declare function main(argv?: string[], { log, error, cwd, io, suites, run, }?: Partial<TestAppIo>): number;
