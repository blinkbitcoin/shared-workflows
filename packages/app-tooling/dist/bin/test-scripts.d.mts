#!/usr/bin/env node
import { type TestScriptsConfig } from '../lib/config.mts';
/** The script modules: what `sources` names, less the test files. */
type Glob = (root: string, pattern: string) => string[];
export declare function scriptModules(root: string, config: TestScriptsConfig, glob?: Glob): string[];
/** The repository-relative paths an lcov report covers, one `SF:` line each. */
export declare function coveredFiles(lcov: string, root: string): Set<string>;
/** The `node --test` arguments: the gates, the coverage over the sources, both reporters, the tests. */
export declare function nodeArguments(config: TestScriptsConfig, lcovFile: string): string[];
/** Command-line entry; returns the exit code. */
export declare function main(argv?: string[], { cwd, log, error, read, run, checkSiblings, makeTemp, remove, glob, realpath, }?: {
    cwd?: string;
    log?: (line: string) => void;
    error?: (line: string) => void;
    read?: (file: string) => string | null;
    run?: (command: string, args: string[], options: {
        cwd: string;
    }) => {
        status: number | null;
        error?: Error;
    };
    checkSiblings?: (argv: string[]) => number;
    makeTemp?: () => string;
    remove?: (directory: string) => void;
    glob?: Glob;
    realpath?: (directory: string) => string;
}): number;
export {};
