#!/usr/bin/env node
import { type SarifFinding } from './security-sarif.mts';
/** Printable ASCII runs of at least `min` bytes, as `strings` would find them. */
export declare const printableRuns: (buffer: Buffer, min?: number) => string[];
/** Build-time and release variable names .env.example mentions: never allowed in the bundle. */
export declare const privateNames: (envExample: string) => string[];
export declare const SECRET_SHAPES: [rule: string, pattern: RegExp][];
/** The text read of one file. */
type ReadText = (file: string, encoding: 'utf8') => string;
/** A file read as bytes, or as text when an encoding is named. */
export interface ReadFile {
    (file: string): Buffer;
    (file: string, encoding: 'utf8'): string;
}
/** A stable name for an exported bundle's location. */
export declare const bundleUri: (file: string) => string;
/** Every finding for one bundle's strings, as security-sarif.mts findings. */
export declare const findingsFor: (file: string, strings: readonly string[], { names, hosts, cleartextHosts, }: {
    names: readonly string[];
    hosts: readonly string[];
    cleartextHosts: readonly string[];
}) => SarifFinding[];
/**
 * A file's text, or '' when the repository has none: an app with no
 * .env.example declares no build-time names, so none can leak by name.
 */
export declare const readOptional: (read: ReadText, file: string) => string;
/** Command-line entry; returns the exit code. */
export declare function main(argv?: string[], { log, error, env, read, }?: {
    log?: (line: string) => void;
    error?: (line: string) => void;
    env?: NodeJS.ProcessEnv;
    read?: ReadFile;
}): number;
export {};
