#!/usr/bin/env node
import { type ExecFileSyncOptions } from 'node:child_process';
import { type CallerPin, type FamilyDependency } from '../lib/pin.mts';
import { type DevDependencies, type Drift } from '../lib/sync-dependencies.mts';
import { type MakefileSynced, type MiseSynced, type WantedFile } from '../lib/sync-files.mts';
import { type MigrationPlan } from '../lib/sync-package-manager.mts';
import { type PlatformPlan } from '../lib/sync-platform-files.mts';
import type { RemovalPlan } from '../lib/sync-removal.mts';
import { type WorkspaceBuilds } from '../lib/sync-workspace.mts';
import { type Caller, type Consumer, type ConsumerIo, type Contract, type Interfaces } from './check-contract.mts';
/** How a command is run: execFileSync, or a test's fake of it. */
export type Exec = (command: string, args: string[], options: ExecFileSyncOptions) => unknown;
/** What a run does to the world, each replaceable in a test. */
interface Effects {
    exec: Exec;
    write: (file: string, text: string) => void;
    log: (line: string) => void;
    error: (line: string) => void;
    io: ConsumerIo;
    devDependencies: DevDependencies;
}
/** The effects main takes, every one optional, and what it reads of this package. */
export type MainEffects = Partial<Effects> & {
    cwd?: string;
    contract?: Contract;
    interfaces?: Interfaces;
};
/** The arguments of a run, as parseArgs reads them. */
export interface Args {
    root: string;
    nativeStack: string;
    ref: string | null;
    from: string | null;
    checkOnly: boolean;
    install: boolean;
    error?: undefined;
}
/** Where to pin this package, or why there is no one commit (pinSource). */
export type PinSource = {
    ref: string;
    source: '--ref' | 'workflows' | 'default';
    pins: CallerPin[];
    error?: undefined;
} | {
    error: string;
};
/** A file the run creates; `caller` marks a CI caller. */
export interface PlannedFile extends WantedFile {
    text: string;
    caller?: true;
}
/** A script that loops through sync/app.mk; `want` is null when there is no shared command. */
export interface Loop {
    name: string;
    have: string;
    want: string | null;
}
/** What sync-tooling would change in an app, as plan gives it. */
export interface SyncPlan {
    missingScripts: Record<string, string>;
    scriptsWithoutSharedCommand: string[];
    differing: {
        name: string;
        have: string;
        want: string;
    }[];
    drift: Drift[];
    missingExpoPackages: string[];
    packagesNotInstalled: string[];
    files: PlannedFile[];
    gitignore: string[];
    mise: MiseSynced | null;
    hooksNotInstalled: boolean;
    makefile: MakefileSynced & {
        created: boolean;
    };
    loops: Loop[];
    migration: MigrationPlan | null;
    appToolingMissing: boolean;
    platformFiles: PlatformPlan;
    tsconfig: string[];
    runners: string[];
    eslint: RemovalPlan;
    prettier: RemovalPlan;
    workspace: WorkspaceBuilds;
}
/** What is out of sync, in words (describePlan). */
export interface PlanDescription {
    problems: string[];
    manual: string[];
    notes: string[];
}
/** An app's findings, as syncFindings gives them. */
export interface SyncFindings extends PlanDescription {
    appToolingMissing: boolean;
    packageManager: string;
    predates: string | null;
    linked: FamilyDependency[];
}
/**
 * What to do when a pnpm command run with its output on the terminal failed:
 * the cause pnpm 12 gives most often after a sync, ERR_PNPM_IGNORED_BUILDS for
 * a dependency of the app's own (sync-tooling allows the shared ones), and the
 * fix, or else the output to read.
 */
export declare const pnpmFailed: (command: string) => string;
/**
 * The version of the copy of this package installed in the app when it has no
 * sync-tooling (pinned before shared-workflows v0.31.0, the first release that
 * has it), else null: not installed, unreadable, or with sync-tooling.
 */
export declare function predatesSyncTooling(root: string, io: Pick<ConsumerIo, 'read'>): string | null;
/** Why `pnpm exec sync-tooling` is not found in an app whose copy is `version`, and how to move on. */
export declare const predates: (version: string, ref: string) => string;
/**
 * The arguments, as `{ root, nativeStack, ref, from, checkOnly, install }`, or
 * `{ error }`. `ref` is null when --ref is not given (the workflows' pin, see
 * pinSource); `from` is the absolute path of the clone, or null. An option's
 * value is never the next option: `--from --check` is a missing value.
 */
export declare function parseArgs(argv: string[], cwd: string): Args | {
    error: string;
};
/**
 * Where to pin this package, as `{ ref, source, pins }`: --ref when given
 * (source '--ref'); else the one ref the app's workflows call shared-workflows
 * at (source 'workflows'), so the package and the workflows are one commit;
 * else v0 (source 'default'). `pins` is every call (lib/pin.mts callerPins, the
 * one-pin row's reader). Workflows that call two or more refs are `{ error }`,
 * naming each call and the fix.
 */
export declare function pinSource(callers: Caller[], ref: string | null): PinSource;
/** Why `dir` is no shared-workflows clone that holds this package, or null when it is one. */
export declare function notAClone(dir: string, io: Pick<ConsumerIo, 'read'>): string | null;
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
 * lib/sync-platform-files.mts), and each step TypeScript 7 needs in its
 * tsconfig.json (lib/sync-tsconfig.mts), each caller that passes an older
 * hosted macOS image as macos-runner, and the ESLint and the Prettier
 * configuration, packages and scripts to remove or rewrite (lib/sync-eslint.mts,
 * lib/sync-prettier.mts).
 *
 * The CI callers it would create are counted as there already: they decide the
 * profiles, so a fresh app gets what its new callers need in the same run. A
 * caller is created only where the app has no file of that name and calls none
 * of its workflows from a file of its own, and at the ref its callers pin.
 */
export declare function plan(given: Consumer, contract: Contract, devDependencies: DevDependencies): SyncPlan;
/**
 * What is out of sync, in words, as `{ problems, manual, notes }`: each
 * problem is a line `--check` fails on; `manual` is the part of them a run
 * cannot fix, the required scripts with no shared command, the looping ones
 * with none, and the platform versions a program cannot write (an Expo
 * configuration, the iOS scene lifecycle), what TypeScript 7 refuses in the
 * app's tsconfig.json (lib/sync-tsconfig.mts) and a caller on an older hosted
 * macOS image; each note is a script the app keeps as its own.
 */
export declare function describePlan(changes: SyncPlan): PlanDescription;
/**
 * The findings for the app at `root`, as `{ problems, manual, notes,
 * appToolingMissing, packageManager, predates, linked }`, or null when there is no package.json
 * there (nothing to sync). `manual` is the part of `problems` a run cannot
 * fix; an unreadable app is one such problem naming why. The last two say how
 * sync-tooling can run there: without this package installed, and under which
 * package manager. The doctor's repository section.
 */
export declare function syncFindings(root: string, { io, contract, devDependencies, }?: {
    io?: ConsumerIo;
    contract?: Contract;
    devDependencies?: DevDependencies;
}): SyncFindings | null;
/** Command-line entry; returns the exit code. */
export declare function main(argv?: string[], { cwd, log, error, io, write, exec: spawn, contract, devDependencies, interfaces, }?: MainEffects): number;
export {};
