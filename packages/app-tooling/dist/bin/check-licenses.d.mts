#!/usr/bin/env node
/** The licenses every repository of the organisation accepts, as SPDX identifiers. */
export declare const DEFAULT_ALLOWED: string[];
/** Whether the SPDX expression `expression` is satisfied by the licenses in `allowed`. */
export declare function licenseAllowed(expression: any, allowed?: string[]): any;
/** Each package of a `pnpm licenses list --json` report whose license is not allowed, as `{ name, license }`. */
export declare function findViolations(report: any, allowed?: string[]): {
    name: any;
    license: string;
}[];
/** `--allow SPDX` (repeatable) and `--root DIR`, as `{ root, extra }`. */
export declare function parseArgs(argv: any, cwd: any): {
    root: any;
    extra: any[];
};
declare const pnpmLicenses: (root: any) => string;
/** Command-line entry; returns the exit code. */
export declare function main(argv?: string[], { log, error, cwd, licenses }?: {
    cwd?: string | undefined;
    error?: ((...data: any[]) => void) | undefined;
    licenses?: typeof pnpmLicenses | undefined;
    log?: ((...data: any[]) => void) | undefined;
}): 0 | 1;
export {};
