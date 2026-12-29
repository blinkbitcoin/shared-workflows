#!/usr/bin/env node
import { type Caller } from '../lib/pin.mts';
/** The consumer's workflow files, as `[{ name, text }]`. */
export declare function readCallers(root: string): Caller[];
/** What main runs its commands with, execFileSync's part it uses. */
export type Exec = (command: string, args: string[], options: {
    cwd: string;
    stdio: 'inherit';
}) => unknown;
/** The effects main has, each replaceable in a test. */
export interface FixToolingPinEffects {
    cwd?: string;
    log?: (line: string) => void;
    error?: (line: string) => void;
    exec?: Exec;
}
/** `{ root }` from the arguments, or `{ error }`. */
export declare function parseArgs(argv: string[], cwd: string): {
    root: string;
    error?: undefined;
} | {
    error: string;
    root?: undefined;
};
/** Command-line entry; returns the exit code. */
export declare function main(argv?: string[], { cwd, log, error, exec }?: FixToolingPinEffects): number;
