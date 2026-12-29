import type { PackageJson } from './sync-dependencies.mts';
import { type ListSources, type RemovalIo, type RemovalPlan, type RemovedTool } from './sync-removal.mts';
/**
 * The names ESLint reads a configuration from: the flat ones, then the legacy
 * .eslintrc ones, which React Native's own template still writes.
 */
export declare const ESLINT_CONFIGURATIONS: string[];
/** ESLint's ignore file: no copy of the lint rules, but nothing reads it once ESLint is gone. */
export declare const ESLINT_IGNORE_FILES: string[];
/** Whether `name` is a package only ESLint uses. */
export declare function isEslintOnly(name: string): boolean;
/**
 * ESLint, as lib/sync-removal.mts reads a tool. The ESLint-only packages other
 * code may also import: `globals` (a browser or worker script's environment),
 * and the TypeScript ESLint packages (a codegen or AST script's parser).
 */
export declare const ESLINT: RemovedTool;
/** What to remove of ESLint (removalPlan): its files, packages, the ones that stay, its scripts and the eslintConfig key. */
export declare function eslintPlan(pkg: PackageJson, root: string, io: RemovalIo, list?: ListSources): RemovalPlan;
/** `pkg` without the packages `plan.packages` names, and without its eslintConfig when the plan found one. */
export declare function withoutEslint(pkg: PackageJson, plan: Pick<RemovalPlan, 'packages' | 'configKey'>): PackageJson;
