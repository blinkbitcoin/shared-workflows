import { type App } from './sync-dependencies.mts';
/** A file an app may get, as FILES lists it; `from` is its starter per stack. */
export interface AppFile {
    path: string;
    from: Partial<Record<string, string>>;
    profile?: string;
    requires?: string;
}
/** A file an app of one stack gets, with the starter it is made from. */
export interface WantedFile {
    path: string;
    from: string;
}
/** versions.json, as far as the mise block reads it. */
export interface Versions {
    tools: Record<string, {
        version: string;
    }>;
    minimums: {
        mise: string;
    };
}
/** .mise.toml as it should be, as miseSynced gives it. */
export interface MiseSynced {
    text: string;
    moved: string[];
}
/** The package scripts CI runs, by contract profile. */
export interface Gates {
    checks: string[];
    unit: string[];
}
/** The Makefile as it should be, as makefileSynced gives it. */
export interface MakefileSynced {
    text: string | null;
    foreign: boolean;
}
/**
 * Each file an app may get: its path in the app, the starter for each stack it
 * applies to (under sync/files/), the contract profile that needs it (checks
 * when unset), and the dependency the app must have for it, when one.
 */
export declare const FILES: AppFile[];
/** The starter text of a sync/files/ entry. */
export declare const starter: (from: string) => string;
/**
 * The configuration files an app of this stack and these profiles gets, as
 * `[{ path, from }]`; `deps` is its dependencies, for a file that requires one.
 */
export declare function wantedFiles(app: App, deps?: Record<string, string>): WantedFile[];
/**
 * The CI callers an app of this stack gets, as `[{ path, from }]`. They decide
 * the profiles rather than follow them, so only the stack and `deps` choose.
 */
export declare function wantedCallers(stack: string, deps?: Record<string, string>): WantedFile[];
/**
 * The ref the app's callers already pin, as written after the `@` (without
 * its quotes), with its `# vX.Y.Z` when they carry one; null when no caller
 * calls shared-workflows.
 */
export declare function existingRef(callers: readonly {
    text: string;
}[]): string | null;
/**
 * A caller starter at the app's ref (`<ref>` or `<sha> # vX.Y.Z`): every call
 * moved to it, each keeping its quotes, its `# vX.Y.Z` replaced by the ref's
 * (or dropped, for a bare ref) after the closing quote; left at the starters'
 * own pin, the guide's release commit with its `# vX.Y.Z`, when there is none.
 */
export declare function atRef(text: string, ref: string | null): string;
/**
 * A caller starter without its `e2e` job, for an app with no Maestro flow yet:
 * the job would make the contract's flows row block every run, and the row is
 * right to, since a suite of no flows proves nothing. The badges job then needs
 * the rest and reports E2E as skipped, which publishes no E2E badge. A starter
 * with no `e2e` job is returned as it is; one that still refers to the job
 * after it is taken out throws, so a change to the starter cannot leave a
 * caller that GitHub refuses.
 */
export declare function withoutE2e(text: string): string;
/** The directories no app commits: shared-workflows' checkout in CI, and Claude Code's worktrees. */
export declare const IGNORED: string[];
/**
 * The entries of IGNORED that `text` (null when there is no .gitignore) does not
 * ignore. A line for the directory or one of its parents counts, anchored or
 * not, with or without its trailing slash.
 */
export declare function gitignoreMissing(text: string | null): string[];
/** `text` with a line for each missing entry appended under one comment. */
export declare function gitignoreWith(text: string | null, missing: readonly string[]): string;
/** The mise tools the shared hooks run: lefthook's pre-commit calls each through mise exec. */
export declare const MISE_TOOLS: string[];
/** The block of [tools] lines sync-tooling owns, at the versions versions.json pins. */
export declare function miseBlock(versions?: Versions): string;
/**
 * `text` (null when there is no .mise.toml) with the block in place, as
 * `{ text, moved }`: `text` is unchanged when it is in sync, and `moved` names
 * each tool of the block the app had declared on a line of its own, which the
 * block now holds instead (two lines for one key is a TOML error).
 */
export declare function miseSynced(text: string | null, versions?: Versions): MiseSynced;
/** The line that brings in the shared targets. */
export declare const MAKE_INCLUDE = "include node_modules/@blinkbitcoin/app-tooling/sync/app.mk";
/** The targets sync/app.mk defines. */
export declare function sharedTargets(text?: string): Set<string>;
/**
 * The scripts of `scripts` that loop through sync/app.mk: each runs `make T`,
 * where T's recipe there is `pnpm <that script>`. A Makefile written before the
 * include often had a script call its target, which then ran the commands.
 */
export declare function loopingScripts(scripts: Record<string, string>, text?: string): string[];
/**
 * The targets of sync/app.mk when the Makefile at `root` includes it, read
 * from the installed package as make reads it; none when it does not include
 * it or the package is not installed. `read` returns a file's text or null.
 * Their names and descriptions are the package's, so an app's checks spare them.
 */
export declare function includedSharedTargets(root: string, read: (file: string) => string | null): Set<string>;
/**
 * The Makefile block: `check-code`, `check` and `ci` over the gates CI runs for
 * this app, given as `{ checks, unit }`, the package scripts of each profile in
 * contract order. check-code is always there, since sync/app.mk's `test` needs
 * it. A gate sync/app.mk has no target for (a script a caller renamed) gets one
 * here, running its script.
 */
export declare function makeBlock({ checks, unit }: Gates, shared?: ReadonlySet<string>): string;
/**
 * The Makefile as it should be, as `{ text, foreign }`: `text` is null when it
 * already is; `foreign` is true when the app's own Makefile does not include
 * the shared targets, which sync-tooling then leaves to the app. A new Makefile
 * is the starter with the block; one with the include gets the block after it.
 */
export declare function makefileSynced(text: string | null, block: string): MakefileSynced;
/** The prepare script that installs the git hooks lefthook.yml defines. */
export declare const PREPARE = "lefthook install";
/** Whether a prepare script installs the hooks. */
export declare const installsHooks: (prepare: string | undefined) => boolean;
