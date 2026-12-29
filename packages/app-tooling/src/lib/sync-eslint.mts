// oxlint and Biome replace ESLint in this family (docs/decisions/0001): the
// oxlint preset carries Expo's ESLint rules over, and Biome keeps the rest. An
// app that still holds an ESLint configuration and ESLint's packages lints
// with nothing that reads them, and knip reports the packages unused. This
// module describes ESLint for sync-tooling to remove (lib/sync-removal.mts):
// the configuration files, the packages only ESLint uses, and the app's
// scripts that still run eslint, which would fail once it is gone (and knip
// reports its binary unlisted).
//
// eslint-plugin-expo stays: the oxlint preset loads it as a JavaScript plugin.
// `globals` and the TypeScript ESLint packages stay while a file other than the
// ESLint configuration imports them.
import type { PackageJson } from './sync-dependencies.mts';
import {
  type ListSources,
  type RemovalIo,
  type RemovalPlan,
  type RemovedTool,
  removalPlan,
  sourceFiles,
  withoutTool,
} from './sync-removal.mts';

/**
 * The names ESLint reads a configuration from: the flat ones, then the legacy
 * .eslintrc ones, which React Native's own template still writes.
 */
export const ESLINT_CONFIGURATIONS = [
  'eslint.config.js',
  'eslint.config.mjs',
  'eslint.config.cjs',
  'eslint.config.ts',
  'eslint.config.mts',
  'eslint.config.cts',
  '.eslintrc.js',
  '.eslintrc.cjs',
  '.eslintrc.yaml',
  '.eslintrc.yml',
  '.eslintrc.json',
  '.eslintrc',
];

/** ESLint's ignore file: no copy of the lint rules, but nothing reads it once ESLint is gone. */
export const ESLINT_IGNORE_FILES = ['.eslintignore'];

/** The package the oxlint preset loads as a JavaScript plugin. */
const KEPT_PLUGIN = 'eslint-plugin-expo';

/** Whether `name` is a package only ESLint uses. */
export function isEslintOnly(name: string): boolean {
  if (name === KEPT_PLUGIN) return false;
  // A scoped shareable configuration or plugin is @scope/eslint-config or
  // @scope/eslint-plugin, alone or with a -suffix (@react-native/eslint-config).
  return (
    name === 'eslint' ||
    name === 'globals' ||
    name.startsWith('eslint-config-') ||
    name.startsWith('eslint-plugin-') ||
    name.startsWith('@eslint/') ||
    // The parsers and plugins only ESLint loads.
    name === 'typescript-eslint' ||
    name.startsWith('@typescript-eslint/') ||
    name === '@babel/eslint-parser' ||
    name === '@babel/eslint-plugin' ||
    /^@[^/]+\/eslint-(?:config|plugin)(?:-|$)/.test(name)
  );
}

/**
 * ESLint, as lib/sync-removal.mts reads a tool. The ESLint-only packages other
 * code may also import: `globals` (a browser or worker script's environment),
 * and the TypeScript ESLint packages (a codegen or AST script's parser).
 */
export const ESLINT: RemovedTool = {
  command: 'eslint',
  configurations: ESLINT_CONFIGURATIONS,
  ignoreFiles: ESLINT_IGNORE_FILES,
  configKey: 'eslintConfig',
  isOnly: isEslintOnly,
  mayBeImported: (name) => name === 'globals' || name === 'typescript-eslint' || name.startsWith('@typescript-eslint/'),
};

/** What to remove of ESLint (removalPlan): its files, packages, the ones that stay, its scripts and the eslintConfig key. */
export function eslintPlan(
  pkg: PackageJson,
  root: string,
  io: RemovalIo,
  list: ListSources = sourceFiles,
): RemovalPlan {
  return removalPlan(ESLINT, pkg, root, io, list);
}

/** `pkg` without the packages `plan.packages` names, and without its eslintConfig when the plan found one. */
export function withoutEslint(pkg: PackageJson, plan: Pick<RemovalPlan, 'packages' | 'configKey'>): PackageJson {
  return withoutTool(ESLINT, pkg, plan);
}
