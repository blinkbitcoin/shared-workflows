#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
/**
 * What to do when a pnpm command run with its output on the terminal failed:
 * the cause pnpm 12 gives most often after a sync, ERR_PNPM_IGNORED_BUILDS for
 * a dependency of the app's own (sync-tooling allows the shared ones), and the
 * fix, or else the output to read.
 */
export declare const pnpmFailed: (command: any) => string;
/**
 * The version of the copy of this package installed in the app when it has no
 * sync-tooling (pinned before sync-tooling shipped, as v0 is until the release
 * after shared-workflows v0.30.0), else null: not installed, unreadable, or
 * with sync-tooling.
 */
export declare function predatesSyncTooling(root: any, io: any): string | null;
/** Why `pnpm exec sync-tooling` is not found in an app whose copy is `version`, and how to move on. */
export declare const predates: (version: any, ref: any) => string;
/**
 * The arguments, as `{ root, nativeStack, ref, from, checkOnly, install }`, or
 * `{ error }`. `ref` is null when --ref is not given (the workflows' pin, see
 * pinSource); `from` is the absolute path of the clone, or null. An option's
 * value is never the next option: `--from --check` is a missing value.
 */
export declare function parseArgs(argv: any, cwd: any): {
    root: any;
    nativeStack: string;
    ref: null;
    from: null;
    checkOnly: boolean;
    install: boolean;
} | {
    error: string;
};
/**
 * Where to pin this package, as `{ ref, source, pins }`: --ref when given
 * (source '--ref'); else the one ref the app's workflows call shared-workflows
 * at (source 'workflows'), so the package and the workflows are one commit;
 * else v0 (source 'default'). `pins` is every call (lib/pin.mjs callerPins, the
 * one-pin row's reader). Workflows that call two or more refs are `{ error }`,
 * naming each call and the fix.
 */
export declare function pinSource(callers: any, ref: any): {
    ref: any;
    source: string;
    pins: any;
    error?: undefined;
} | {
    ref?: undefined;
    source?: undefined;
    pins?: undefined;
    error: string;
};
/** Why `dir` is no shared-workflows clone that holds this package, or null when it is one. */
export declare function notAClone(dir: any, io: any): string | null;
/**
 * What sync-tooling would change in an app, as `{ missingScripts,
 * scriptsWithoutSharedCommand, differing, drift, missingExpoPackages,
 * packagesNotInstalled, files, gitignore, mise, hooksNotInstalled, makefile,
 * loops, migration, appToolingMissing, platformFiles, tsconfig, eslint,
 * prettier }`: the scripts to add
 * (name to command), the required scripts with no shared command, the scripts
 * that differ from the shared one, the dev dependencies off their shared
 * version, the SDK-tied packages to add, and the pinned packages node_modules
 * does not hold at their version (why a run after a failed install installs,
 * though package.json is already right); then the starter files the app lacks,
 * the directories its .gitignore misses, .mise.toml as it should be (null when
 * it is), and whether the app's own prepare script leaves the hooks
 * uninstalled; the Makefile as it should be (`{ text, foreign }`, text null
 * when it is), the scripts that loop through sync/app.mk, how to move the app
 * to pnpm (null when it is on pnpm), whether it lacks this package, and the
 * platform versions in its own files (`{ edits, manual }`,
 * lib/sync-platform-files.mjs), and each step TypeScript 7 needs in its
 * tsconfig.json (lib/sync-tsconfig.mjs), each caller that passes an older
 * hosted macOS image as macos-runner, and the ESLint and the Prettier
 * configuration, packages and scripts to remove or rewrite (lib/sync-eslint.mjs,
 * lib/sync-prettier.mjs).
 *
 * The CI callers it would create are counted as there already: they decide the
 * profiles, so a fresh app gets what its new callers need in the same run. A
 * caller is created only where the app has no file of that name and calls none
 * of its workflows from a file of its own, and at the ref its callers pin.
 */
export declare function plan(given: any, contract: any, devDependencies: any): {
    missingScripts: {
        prepare: string;
    };
    scriptsWithoutSharedCommand: any[];
    differing: {
        name: string;
        have: any;
        want: string;
    }[];
    drift: any;
    missingExpoPackages: string[];
    packagesNotInstalled: string[];
    files: ({
        path: string;
        from: any;
        text: any;
        caller: boolean;
    } | {
        path: string;
        from: any;
        text: string;
    })[];
    gitignore: string[];
    mise: {
        text: any;
        moved: string[];
    } | null;
    hooksNotInstalled: boolean;
    makefile: {
        text: string | null;
        foreign: boolean;
        created: boolean;
    };
    loops: {
        name: string;
        have: any;
        want: any;
    }[];
    migration: {
        manager: any;
        lockfiles: string[];
        importLockfile: boolean;
        resolvesAfresh: boolean;
        scripts: {
            rewritten: {};
            changed: {
                name: string;
                have: any;
                want: any;
            }[];
            stillOtherManager: {
                name: string;
                command: any;
            }[];
        };
        workspaces: any[] | null;
        workspacesToMoveByHand: any;
        hasOverrides: boolean;
        leftovers: string[];
    } | null;
    appToolingMissing: boolean;
    platformFiles: {
        edits: any[];
        manual: string[];
    };
    tsconfig: string[];
    runners: any;
    eslint: {
        files: string[];
        packages: {
            name: string;
            field: string;
        }[];
        kept: {
            name: string;
            files: any;
        }[];
        scripts: {
            name: string;
            have: any;
            want: any;
        }[];
        configKey: boolean;
    };
    prettier: {
        files: string[];
        packages: {
            name: string;
            field: string;
        }[];
        kept: {
            name: string;
            files: any;
        }[];
        scripts: {
            name: string;
            have: any;
            want: any;
        }[];
        configKey: boolean;
    };
    workspace: {
        text: null;
        added: never[];
        manual: null;
    } | {
        text: string;
        added: any;
        manual: null;
    } | {
        text: null;
        added: never[];
        manual: string;
    };
};
/**
 * What is out of sync, in words, as `{ problems, manual, notes }`: each
 * problem is a line `--check` fails on; `manual` is the part of them a run
 * cannot fix, the required scripts with no shared command, the looping ones
 * with none, and the platform versions a program cannot write (an Expo
 * configuration, the iOS scene lifecycle), what TypeScript 7 refuses in the
 * app's tsconfig.json (lib/sync-tsconfig.mjs) and a caller on an older hosted
 * macOS image; each note is a script the app keeps as its own.
 */
export declare function describePlan(changes: any): {
    manual: any[];
    problems: any[];
    notes: any[];
};
/**
 * The findings for the app at `root`, as `{ problems, manual, notes,
 * appToolingMissing, packageManager, predates, linked }`, or null when there is no package.json
 * there (nothing to sync). `manual` is the part of `problems` a run cannot
 * fix; an unreadable app is one such problem naming why. The last two say how
 * sync-tooling can run there: without this package installed, and under which
 * package manager. The doctor's repository section.
 */
export declare function syncFindings(root: any, { io, contract, devDependencies }?: {
    contract?: any;
    devDependencies?: {
        pins: any;
        when: any;
        expoInstall: any;
        allowBuilds: string[];
    } | undefined;
    io?: {
        read(file: any): string | null;
        exists(file: any): boolean;
        isNonEmptyDir(dir: any): boolean;
        list(dir: any): string[];
        tracked(root: any, dir: any): boolean;
        append(file: any, text: any): void;
    } | undefined;
}): {
    problems: any[];
    manual: any[];
    notes: any[];
    appToolingMissing: boolean;
    packageManager: any;
    predates: string | null;
    linked: {
        name: string;
        field: string;
        spec: string;
    }[];
} | null;
/** Command-line entry; returns the exit code. */
export declare function main(argv?: string[], { cwd, log, error, io, write, exec: spawn, contract, devDependencies, interfaces, }?: {
    contract?: any;
    cwd?: string | undefined;
    devDependencies?: {
        pins: any;
        when: any;
        expoInstall: any;
        allowBuilds: string[];
    } | undefined;
    error?: ((...data: any[]) => void) | undefined;
    exec?: typeof execFileSync | undefined;
    interfaces?: any;
    io?: {
        read(file: any): string | null;
        exists(file: any): boolean;
        isNonEmptyDir(dir: any): boolean;
        list(dir: any): string[];
        tracked(root: any, dir: any): boolean;
        append(file: any, text: any): void;
    } | undefined;
    log?: ((...data: any[]) => void) | undefined;
    write?: typeof writeFileSync | undefined;
}): 0 | 1 | 2;
