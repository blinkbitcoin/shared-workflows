/**
 * Each file an app may get: its path in the app, the starter for each stack it
 * applies to (under sync/files/), the contract profile that needs it (checks
 * when unset), and the dependency the app must have for it, when one.
 */
export declare const FILES: ({
    path: string;
    from: {
        expo: string;
        bare: string;
    };
    profile?: undefined;
    requires?: undefined;
} | {
    path: string;
    from: {
        expo: string;
        bare?: undefined;
    };
    profile: string;
    requires?: undefined;
} | {
    path: string;
    from: {
        expo: string;
        bare: string;
    };
    profile: string;
    requires?: undefined;
} | {
    profile?: undefined;
    path: string;
    from: {
        bare?: undefined;
        expo: string;
    };
    requires: string;
})[];
/** The starter text of a sync/files/ entry. */
export declare const starter: (from: any) => string;
/**
 * The configuration files an app of this stack and these profiles gets, as
 * `[{ path, from }]`; `deps` is its dependencies, for a file that requires one.
 */
export declare function wantedFiles(app: any, deps?: {}): {
    path: string;
    from: any;
}[];
/**
 * The CI callers an app of this stack gets, as `[{ path, from }]`. They decide
 * the profiles rather than follow them, so only the stack and `deps` choose.
 */
export declare function wantedCallers(stack: any, deps?: {}): {
    path: string;
    from: any;
}[];
/**
 * The ref the app's callers already pin, as written after the `@` (without
 * its quotes), with its `# vX.Y.Z` when they carry one; null when no caller
 * calls shared-workflows.
 */
export declare function existingRef(callers: any): string | null | undefined;
/**
 * A caller starter at the app's ref (`<ref>` or `<sha> # vX.Y.Z`): every call
 * moved to it, each keeping its quotes, its `# vX.Y.Z` replaced by the ref's
 * (or dropped, for a bare ref) after the closing quote; left at the starters'
 * own pin, the guide's release commit with its `# vX.Y.Z`, when there is none.
 */
export declare function atRef(text: any, ref: any): any;
/**
 * A caller starter without its `e2e` job, for an app with no Maestro flow yet:
 * the job would make the contract's flows row block every run, and the row is
 * right to, since a suite of no flows proves nothing. The badges job then needs
 * the rest and reports E2E as skipped, which publishes no E2E badge. A starter
 * with no `e2e` job is returned as it is; one that still refers to the job
 * after it is taken out throws, so a change to the starter cannot leave a
 * caller that GitHub refuses.
 */
export declare function withoutE2e(text: any): any;
/** The directories no app commits: shared-workflows' checkout in CI, and Claude Code's worktrees. */
export declare const IGNORED: string[];
/**
 * The entries of IGNORED that `text` (null when there is no .gitignore) does not
 * ignore. A line for the directory or one of its parents counts, anchored or
 * not, with or without its trailing slash.
 */
export declare function gitignoreMissing(text: any): string[];
/** `text` with a line for each missing entry appended under one comment. */
export declare function gitignoreWith(text: any, missing: any): string;
/** The mise tools the shared hooks run: lefthook's pre-commit calls each through mise exec. */
export declare const MISE_TOOLS: string[];
/** The block of [tools] lines sync-tooling owns, at the versions versions.json pins. */
export declare function miseBlock(versions?: any): string;
/**
 * `text` (null when there is no .mise.toml) with the block in place, as
 * `{ text, moved }`: `text` is unchanged when it is in sync, and `moved` names
 * each tool of the block the app had declared on a line of its own, which the
 * block now holds instead (two lines for one key is a TOML error).
 */
export declare function miseSynced(text: any, versions?: any): {
    text: any;
    moved: (string | undefined)[];
};
/** The line that brings in the shared targets. */
export declare const MAKE_INCLUDE = "include node_modules/@blinkbitcoin/app-tooling/sync/app.mk";
/** The targets sync/app.mk defines. */
export declare function sharedTargets(text?: string): Set<string | undefined>;
/**
 * The scripts of `scripts` that loop through sync/app.mk: each runs `make T`,
 * where T's recipe there is `pnpm <that script>`. A Makefile written before the
 * include often had a script call its target, which then ran the commands.
 */
export declare function loopingScripts(scripts: any, text?: string): string[];
/**
 * The targets of sync/app.mk when the Makefile at `root` includes it, read
 * from the installed package as make reads it; none when it does not include
 * it or the package is not installed. `read` returns a file's text or null.
 * Their names and descriptions are the package's, so an app's checks spare them.
 */
export declare function includedSharedTargets(root: any, read: any): Set<unknown>;
/**
 * The Makefile block: `check-code`, `check` and `ci` over the gates CI runs for
 * this app, given as `{ checks, unit }`, the package scripts of each profile in
 * contract order. check-code is always there, since sync/app.mk's `test` needs
 * it. A gate sync/app.mk has no target for (a script a caller renamed) gets one
 * here, running its script.
 */
export declare function makeBlock({ checks, unit }: {
    checks: any;
    unit: any;
}, shared?: Set<string | undefined>): string;
/**
 * The Makefile as it should be, as `{ text, foreign }`: `text` is null when it
 * already is; `foreign` is true when the app's own Makefile does not include
 * the shared targets, which sync-tooling then leaves to the app. A new Makefile
 * is the starter with the block; one with the include gets the block after it.
 */
export declare function makefileSynced(text: any, block: any): {
    text: string | null;
    foreign: boolean;
};
/** The prepare script that installs the git hooks lefthook.yml defines. */
export declare const PREPARE = "lefthook install";
/** Whether a prepare script installs the hooks. */
export declare const installsHooks: (prepare: any) => any;
