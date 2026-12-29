/** Each other manager's lockfiles. */
export declare const LOCKFILES: {
    'package-lock.json': string;
    'npm-shrinkwrap.json': string;
    'yarn.lock': string;
    'bun.lockb': string;
    'bun.lock': string;
};
/** Files of the other managers that may hold settings a human should carry over, or drop. */
export declare const LEFTOVERS: string[];
/** One script's command with each unambiguous call to npm, npx or yarn made pnpm's. */
export declare function toPnpm(command: any): any;
/**
 * The scripts made pnpm's, as `{ rewritten, changed, stillOtherManager }`:
 * `rewritten` is every script after the move, `changed` each one rewritten
 * (`{ name, have, want }`), `stillOtherManager` each one that still calls
 * another manager after it (`{ name, command }`), for a human.
 */
export declare function pnpmScripts(scripts?: {}): {
    rewritten: {};
    changed: {
        name: string;
        have: unknown;
        want: any;
    }[];
    stillOtherManager: {
        name: string;
        command: any;
    }[];
};
/** The workspace globs of an npm or yarn `workspaces` field, either form, or null. */
export declare function workspacePackages(pkg: any): any[] | null;
/** pnpm-workspace.yaml for those globs. */
export declare const workspaceYaml: (packages: any) => string;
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
export declare function migrationPlan(pkg: any, exists: any): {
    manager: any;
    lockfiles: string[];
    importLockfile: boolean;
    resolvesAfresh: boolean;
    scripts: {
        rewritten: {};
        changed: {
            name: string;
            have: unknown;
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
/** `pkg` on pnpm `version`: packageManager set, the scripts rewritten, `workspaces` gone once moved. */
export declare function migratedPackage(pkg: any, plan: any, version: any): any;
/** What a human still has to do after the move, one line each. */
export declare function migrationNotes(plan: any): any[];
