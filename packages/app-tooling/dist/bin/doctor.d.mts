#!/usr/bin/env node
import { execSync } from 'node:child_process';
import { existsSync } from 'node:fs';
export declare const DEFAULTS: string;
/** sync-tooling run with this package not installed: its own usage line (the doctor test holds the two equal). */
export declare const BOOTSTRAP = "pnpm dlx --package=\"github:blinkbitcoin/shared-workflows#v0&path:/packages/app-tooling\" sync-tooling";
export declare function parseVersion(output: any): number[] | null;
export declare function compareVersions(a: any, b: any): -1 | 0 | 1;
/** A versioned tool: found, and at least its minimum. `run` is injectable. */
export declare function checkTool(tool: any, run?: typeof execSync): {
    ok: boolean;
    reason: string;
    version?: undefined;
} | {
    reason?: undefined;
    ok: boolean;
    version: string;
};
/** A pass/fail probe: no version to parse, the exit status is the answer. */
export declare function checkCommand(entry: any, run?: typeof execSync): {
    ok: boolean;
    reason?: undefined;
} | {
    ok: boolean;
    reason: string;
};
/**
 * The package's requirements with a repository's on top: an entry of the same
 * name replaces the package's, a new one is added, and `"skip": true` drops it.
 */
export declare function mergeRequirements(base: any, local?: {}): {};
/** The requirements for the repository at `root`. A malformed file throws, naming it. */
export declare function readRequirements(root: any, { defaults }?: {
    defaults?: string | undefined;
}): {};
/** The command that applies sync-tooling's findings in this app, given how it can run there. */
export declare function syncFix(findings: any): "pnpm dlx --package=\"github:blinkbitcoin/shared-workflows#v0&path:/packages/app-tooling\" sync-tooling" | "pnpm exec sync-tooling";
/** What `check` assumes with no scope: every platform required. */
export declare const EVERYTHING: {
    [k: string]: {
        level: string;
        reason: string;
    };
};
/**
 * The doctor itself; returns the exit code. Everything it touches is
 * injectable, so a test decides what is installed, what is set, which files
 * the repository has and what it builds (`scope`, lib/doctor-scope.mjs).
 */
export declare function check(req: any, { root, platform, env, run, write, exists, scope, syncFindings }: {
    env?: NodeJS.ProcessEnv | undefined;
    exists?: typeof existsSync | undefined;
    platform?: NodeJS.Platform | undefined;
    root?: string | undefined;
    run?: typeof execSync | undefined;
    scope?: {
        [k: string]: {
            level: string;
            reason: string;
        };
    } | undefined;
    syncFindings?: null | undefined;
    write: any;
}): 0 | 1;
/**
 * What the repository at `root` builds, for `check`: lib/doctor-scope.mjs over
 * what check-contract reads of it. One it cannot read has every tool checked,
 * and sync-tooling's findings say why it cannot.
 */
export declare function repositoryScope(root: any, { platform, repositoryIo }?: {
    platform?: NodeJS.Platform | undefined;
    repositoryIo?: {
        read(file: any): string | null;
        exists(file: any): boolean;
        isNonEmptyDir(dir: any): boolean;
        list(dir: any): string[];
        tracked(root: any, dir: any): boolean;
        append(file: any, text: any): void;
    } | undefined;
}): {
    ios: {
        level: string;
        reason: string;
    };
    android: {
        level: string;
        reason: string;
    };
    app: {
        level: string;
        reason: string;
    };
} | {
    app: any;
};
/** Command-line entry; returns the exit code. */
export declare function main(argv?: string[], { cwd, write, error, ...io }?: {
    cwd?: string | undefined;
    error?: ((...data: any[]) => void) | undefined;
    write?: ((text: any) => boolean) | undefined;
}): 0 | 1 | 2;
