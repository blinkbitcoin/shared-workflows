#!/usr/bin/env node
/**
 * Every resolution line in `lockfile` that is neither the registry nor this
 * family at `pin`, as `line: text`. With no single pin, or a tag that moves,
 * no git source is allowed. A caller through `workflowsPin` never passes a tag
 * (it refuses one); the guard is for this function called on its own.
 */
export declare function foreignResolutions(lockfile: any, pin: any): string[];
/** Command-line entry; returns the exit code. */
export declare function main(argv?: never[], { cwd, log, error }?: {
    cwd?: string | undefined;
    error?: ((...data: any[]) => void) | undefined;
    log?: ((...data: any[]) => void) | undefined;
}): 0 | 1 | 2;
