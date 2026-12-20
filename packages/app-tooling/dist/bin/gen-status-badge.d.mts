#!/usr/bin/env node
/** Write `<name>.svg` + `<name>.json` into `outDir`; returns the badge. */
export declare function writeStatusBadge({ outDir, name, label, result }: {
    label: any;
    name: any;
    outDir?: string | undefined;
    result: any;
}): {
    label: any;
    message: any;
    color: any;
};
/** Command-line entry; returns the exit code. */
export declare function main(argv?: string[], { log, error }?: {
    error?: ((...data: any[]) => void) | undefined;
    log?: ((...data: any[]) => void) | undefined;
}): 0 | 1;
