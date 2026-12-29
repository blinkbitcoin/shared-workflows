import type { PackageJson } from './sync-dependencies.mts';
import { type ListSources, type RemovalIo, type RemovalPlan, type RemovedTool } from './sync-removal.mts';
/**
 * The names Prettier reads a configuration from (prettier.io/docs/configuration):
 * .prettierrc, as JSON or YAML, and its other forms, then prettier.config.*.
 * React Native's own template writes .prettierrc.js.
 */
export declare const PRETTIER_CONFIGURATIONS: string[];
/** Prettier's ignore file: no copy of the formatting options, but nothing reads it once Prettier is gone. */
export declare const PRETTIER_IGNORE_FILES: string[];
/** Whether `name` is a package only Prettier uses. */
export declare function isPrettierOnly(name: string): boolean;
/** Prettier, as lib/sync-removal.mts reads a tool. Only `prettier` itself is a package other code imports. */
export declare const PRETTIER: RemovedTool;
/** What to remove of Prettier (removalPlan): its files, packages, the ones that stay, its scripts and the prettier key. */
export declare function prettierPlan(pkg: PackageJson, root: string, io: RemovalIo, list?: ListSources): RemovalPlan;
/** `pkg` without the packages `plan.packages` names, and without its prettier key when the plan found one. */
export declare function withoutPrettier(pkg: PackageJson, plan: Pick<RemovalPlan, 'packages' | 'configKey'>): PackageJson;
