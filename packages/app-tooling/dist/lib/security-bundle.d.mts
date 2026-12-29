#!/usr/bin/env node
import { readFileSync } from 'node:fs';
/** Printable ASCII runs of at least `min` bytes, as `strings` would find them. */
export declare const printableRuns: (buffer: any, min?: number) => any[];
/** Build-time and release variable names .env.example mentions: never allowed in the bundle. */
export declare const privateNames: (envExample: any) => unknown[];
export declare const SECRET_SHAPES: (string | RegExp)[][];
/** A stable name for an exported bundle's location. */
export declare const bundleUri: (file: any) => any;
/** Every finding for one bundle's strings, as security-sarif.mjs findings. */
export declare const findingsFor: (file: any, strings: any, { names, hosts, cleartextHosts }: {
    cleartextHosts: any;
    hosts: any;
    names: any;
}) => {
    ruleId: string;
    file: any;
    line: number;
    severity: string;
    message: string;
}[];
/**
 * A file's text, or '' when the repository has none: an app with no
 * .env.example declares no build-time names, so none can leak by name.
 */
export declare const readOptional: (read: any, file: any) => any;
/** Command-line entry; returns the exit code. */
export declare function main(argv?: string[], { log, error, env, read }?: {
    env?: NodeJS.ProcessEnv | undefined;
    error?: ((...data: any[]) => void) | undefined;
    log?: ((...data: any[]) => void) | undefined;
    read?: typeof readFileSync | undefined;
}): 0 | 2;
