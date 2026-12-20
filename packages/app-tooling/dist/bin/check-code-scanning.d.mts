#!/usr/bin/env node
import { yamlList } from '../lib/codeql-config.mjs';
export { yamlList };
export declare const DEFAULT_CONFIG: string;
/**
 * What the configuration asks CodeQL for: `{ queries, filters, warnings }`,
 * or a thrown Error naming the entry it cannot map.
 */
export declare function plan(text: any, config: any, language: any): {
    queries: string[];
    filters: string[];
    warnings: string[];
};
/** Every result across a SARIF log's runs, in report order. */
export declare const findings: (sarif: any) => any;
/** The report lines and the counts for a SARIF log. */
export declare const summarize: (sarif: any) => {
    open: any;
    suppressed: number;
    lines: any;
};
/** A file's text, or null when it does not exist; any other failure is thrown. */
export declare function readOptional(file: any): string | null;
/** The arguments, as `{ root, config, language }`. */
export declare function parseArgs(argv: any, cwd: any): {
    root: any;
    config: string;
    language: string;
};
/** Whether `name` is an executable on the PATH in `env`. */
export declare function onPath(name: any, env: any): any;
/** A command's status and output, run in `cwd`. */
export declare function capture(command: any, args: any, { cwd, env }: {
    cwd: any;
    env: any;
}): {
    status: number | null;
    stdout: string;
};
/** A command run in `cwd` with its output, both streams, written to `logFile`; returns its status. */
export declare function logged(command: any, args: any, { cwd, env, logFile }: {
    cwd: any;
    env: any;
    logFile: any;
}): number | null;
/** The CodeQL CLI as a command and its leading arguments, or null when there is none. */
export declare function findCli(env: any, cwd: any): string[] | null;
/** Command-line entry; returns the exit code. */
export declare function main(argv?: string[], { log, error, cwd, env }?: {
    cwd?: string | undefined;
    env?: NodeJS.ProcessEnv | undefined;
    error?: ((...data: any[]) => void) | undefined;
    log?: ((...data: any[]) => void) | undefined;
}): 0 | 1;
