import type { DependencyField } from './pin.mts';
import type { PackageJson } from './sync-dependencies.mts';
import { type ScriptChange } from './sync-scripts.mts';
/**
 * A tool sync-tooling removes, as lib/sync-eslint.mts and lib/sync-prettier.mts
 * describe one.
 */
export interface RemovedTool {
    /** The program a script runs it by. */
    command: string;
    /** The names it reads a configuration from. */
    configurations: string[];
    /** Its ignore files, which nothing reads once it is gone. */
    ignoreFiles: string[];
    /** Its configuration key in package.json. */
    configKey: string;
    /** Whether a package is only the tool's. */
    isOnly: (name: string) => boolean;
    /** Whether other code may import such a package. */
    mayBeImported: (name: string) => boolean;
}
/** What to remove of a tool, as removalPlan gives it. */
export interface RemovalPlan {
    files: string[];
    packages: {
        name: string;
        field: DependencyField;
    }[];
    kept: {
        name: string;
        files: string[];
    }[];
    scripts: ScriptChange[];
    configKey: boolean;
}
/** How the removal reads an app's files. */
export interface RemovalIo {
    exists: (file: string) => boolean;
    read: (file: string) => string | null;
}
/** Names the app's source files under a root. */
export type ListSources = (root: string) => string[];
/** The app's source files under `root`, relative to it, outside node_modules, native and output directories and dot directories. */
export declare function sourceFiles(root: string, dir?: string): string[];
/**
 * What to remove of `tool`, as `{ files, packages, kept, scripts, configKey }`:
 * the configuration and ignore files the app holds, each package only the tool
 * uses with the package.json field it is in (`{ name, field }`), the ones a
 * file outside the tool's configuration imports, which stay, as
 * `{ name, files }` (empty when none do), the scripts that run the tool
 * (scriptsRunning), and whether package.json holds the tool's configuration
 * key. `list(root)` names the app's source files.
 */
export declare function removalPlan(tool: RemovedTool, pkg: PackageJson, root: string, io: RemovalIo, list?: ListSources): RemovalPlan;
/**
 * `pkg` without the packages `plan.packages` names, and without the tool's
 * configuration key when the plan found one.
 */
export declare function withoutTool(tool: RemovedTool, pkg: PackageJson, plan: Pick<RemovalPlan, 'packages' | 'configKey'>): PackageJson;
