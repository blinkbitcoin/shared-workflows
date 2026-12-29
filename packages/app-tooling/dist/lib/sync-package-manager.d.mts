import type { PackageJson } from './sync-dependencies.mts';
/** Each other manager's lockfiles. */
export declare const LOCKFILES: Record<string, string>;
/** Files of the other managers that may hold settings a human should carry over, or drop. */
export declare const LEFTOVERS: string[];
/** One script's command with each unambiguous call to npm, npx or yarn made pnpm's. */
export declare function toPnpm(command: string): string;
/** An app's scripts moved to pnpm, as pnpmScripts gives them. */
export interface PnpmScripts {
    rewritten: Record<string, string>;
    changed: {
        name: string;
        have: string;
        want: string;
    }[];
    stillOtherManager: {
        name: string;
        command: string;
    }[];
}
/** How to move an app to pnpm, as migrationPlan gives it. */
export interface MigrationPlan {
    manager: string;
    lockfiles: string[];
    importLockfile: boolean;
    resolvesAfresh: boolean;
    scripts: PnpmScripts;
    workspaces: string[] | null;
    workspacesToMoveByHand: boolean;
    hasOverrides: boolean;
    leftovers: string[];
}
/**
 * The scripts made pnpm's, as `{ rewritten, changed, stillOtherManager }`:
 * `rewritten` is every script after the move, `changed` each one rewritten
 * (`{ name, have, want }`), `stillOtherManager` each one that still calls
 * another manager after it (`{ name, command }`), for a human.
 */
export declare function pnpmScripts(scripts?: Record<string, string>): PnpmScripts;
/** The workspace globs of an npm or yarn `workspaces` field, either form, or null. */
export declare function workspacePackages(pkg: PackageJson): string[] | null;
/** pnpm-workspace.yaml for those globs. */
export declare const workspaceYaml: (packages: readonly string[]) => string;
/**
 * How to move the app at hand to pnpm, or null when it is on pnpm already:
 * `{ manager, lockfiles, importLockfile, resolvesAfresh, scripts, workspaces,
 * workspacesToMoveByHand, hasOverrides, leftovers }`; `resolvesAfresh` is a
 * bun lockfile pnpm cannot import.
 * `exists(name)` says whether a file of the app's root exists. The manager is
 * the one `packageManager` names, else the one whose lockfile is there. With a
 * pnpm-lock.yaml already beside it, another lockfile is stale: it goes, and
 * nothing is imported. `workspaces` is the globs to move into a new
 * pnpm-workspace.yaml (null with none, or with that file there already).
 */
export declare function migrationPlan(pkg: PackageJson, exists: (name: string) => boolean): MigrationPlan | null;
/** `pkg` on pnpm `version`: packageManager set, the scripts rewritten, `workspaces` gone once moved. */
export declare function migratedPackage(pkg: PackageJson, plan: Pick<MigrationPlan, 'scripts' | 'workspaces'>, version: string): PackageJson;
/** What a human still has to do after the move, one line each. */
export declare function migrationNotes(plan: MigrationPlan): string[];
