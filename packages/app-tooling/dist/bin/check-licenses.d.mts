#!/usr/bin/env node
/** The licenses every repository of the organisation accepts, as SPDX identifiers. */
export declare const DEFAULT_ALLOWED: string[];
/** Whether the SPDX expression `expression` is satisfied by the licenses in `allowed`. */
/** What `pnpm licenses list --json` prints, as read here: license expression to the packages under it. */
export type LicenseReport = Record<string, {
    name: string;
}[]>;
export declare function licenseAllowed(expression: string, allowed?: string[]): boolean;
/** Each package of a `pnpm licenses list --json` report whose license is not allowed, as `{ name, license }`. */
export declare function findViolations(report: LicenseReport, allowed?: string[]): {
    name: string;
    license: string;
}[];
/** `--allow SPDX` (repeatable) and `--root DIR`, as `{ root, extra }`. */
export declare function parseArgs(argv: string[], cwd: string): {
    root: string;
    extra: string[];
};
/** Command-line entry; returns the exit code. */
export declare function main(argv?: string[], { log, error, cwd, licenses, }?: {
    log?: (line: string) => void;
    error?: (line: string) => void;
    cwd?: string;
    licenses?: (root: string) => string;
}): number;
