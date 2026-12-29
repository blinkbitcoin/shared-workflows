#!/usr/bin/env node
import { yamlList } from '../lib/codeql-config.mts';
import type { SarifLog } from '../lib/security-sarif.mts';
export { yamlList };
export declare const DEFAULT_CONFIG: string;
/** What the configuration asks CodeQL for. */
export interface Plan {
    queries: string[];
    filters: string[];
    warnings: string[];
}
/** One result of a SARIF log, as the report prints it. */
export interface CodeqlFinding {
    ruleId: string;
    location: string;
    message: string;
    suppressed: boolean;
}
/** What the command line asks for. */
export interface ScanOptions {
    root: string;
    config: string;
    language: string;
}
/** Where a command runs and with which environment. */
export interface CommandOptions {
    cwd: string;
    env: NodeJS.ProcessEnv;
}
/**
 * What the configuration asks CodeQL for: `{ queries, filters, warnings }`,
 * or a thrown Error naming the entry it cannot map.
 */
export declare function plan(text: string, config: string, language: string): Plan;
/** Every result across a SARIF log's runs, in report order. */
export declare const findings: (sarif: SarifLog) => CodeqlFinding[];
/** The report lines and the counts for a SARIF log. */
export declare const summarize: (sarif: SarifLog) => {
    open: number;
    suppressed: number;
    lines: string[];
};
/** A file's text, or null when it does not exist; any other failure is thrown. */
export declare function readOptional(file: string): string | null;
/** The arguments, as `{ root, config, language }`. */
export declare function parseArgs(argv: readonly string[], cwd: string): ScanOptions;
/** Whether `name` is an executable on the PATH in `env`. */
export declare function onPath(name: string, env: NodeJS.ProcessEnv): boolean;
/** A command's status and output, run in `cwd`. */
export declare function capture(command: string, args: readonly string[], { cwd, env }: CommandOptions): {
    status: number | null;
    stdout: string;
};
/** A command run in `cwd` with its output, both streams, written to `logFile`; returns its status. */
export declare function logged(command: string, args: readonly string[], { cwd, env, logFile }: CommandOptions & {
    logFile: string;
}): number | null;
/** The CodeQL CLI as a command and its leading arguments, or null when there is none. */
export declare function findCli(env: NodeJS.ProcessEnv, cwd: string): [command: string, ...lead: string[]] | null;
/** Command-line entry; returns the exit code. */
export declare function main(argv?: string[], { log, error, cwd, env, }?: {
    log?: (line: string) => void;
    error?: (line: string) => void;
    cwd?: string;
    env?: NodeJS.ProcessEnv;
}): number;
