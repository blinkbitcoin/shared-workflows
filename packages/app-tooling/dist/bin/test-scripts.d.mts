#!/usr/bin/env node
import { globFiles } from '../lib/glob-files.mts';
import { main as siblings } from './check-test-siblings.mts';
/** The script modules: what `sources` names, less the test files. */
export declare function scriptModules(root: any, config: any, glob?: typeof globFiles): unknown[];
/** The repository-relative paths an lcov report covers, one `SF:` line each. */
export declare function coveredFiles(lcov: any, root: any): Set<unknown>;
/** The `node --test` arguments: the gates, the coverage over the sources, both reporters, the tests. */
export declare function nodeArguments(config: any, lcovFile: any): any[];
/** Command-line entry; returns the exit code. */
export declare function main(argv?: string[], { cwd, log, error, read, run, checkSiblings, makeTemp, remove, glob, realpath, }?: {
    checkSiblings?: typeof siblings | undefined;
    cwd?: string | undefined;
    error?: ((...data: any[]) => void) | undefined;
    glob?: typeof globFiles | undefined;
    log?: ((...data: any[]) => void) | undefined;
    makeTemp?: (() => string) | undefined;
    read?: ((file: any) => string | null) | undefined;
    realpath?: ((directory: any) => any) | undefined;
    remove?: ((directory: any) => void) | undefined;
    run?: ((command: any, args: any, options: any) => import("node:child_process").SpawnSyncReturns<string>) | undefined;
}): number;
