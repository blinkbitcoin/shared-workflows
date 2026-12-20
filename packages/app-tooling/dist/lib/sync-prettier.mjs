// Biome formats in this family: the shared check:format is `biome format .`,
// and fix:lint's `biome check --write .` writes the formatting. React Native's
// own template ships Prettier, and an app that keeps Prettier's configuration
// has an editor that finds it and formats with Prettier, against Biome, while
// knip reports the packages unused. This module describes Prettier for
// sync-tooling to remove (lib/sync-removal.mjs): the configuration and ignore
// files, the prettier key in package.json, the packages only Prettier uses, and
// the app's scripts that still run prettier, which would fail once it is gone.
//
// eslint-config-prettier and eslint-plugin-prettier are ESLint packages, which
// lib/sync-eslint.mjs drops. `prettier` itself stays while a file other than
// the Prettier configuration imports it (a script that formats what it writes).
import { removalPlan, sourceFiles, withoutTool } from './sync-removal.mjs';
/**
 * The names Prettier reads a configuration from (prettier.io/docs/configuration):
 * .prettierrc, as JSON or YAML, and its other forms, then prettier.config.*.
 * React Native's own template writes .prettierrc.js.
 */
export const PRETTIER_CONFIGURATIONS = [
    '.prettierrc',
    '.prettierrc.json',
    '.prettierrc.yml',
    '.prettierrc.yaml',
    '.prettierrc.json5',
    '.prettierrc.js',
    '.prettierrc.ts',
    '.prettierrc.mjs',
    '.prettierrc.mts',
    '.prettierrc.cjs',
    '.prettierrc.cts',
    '.prettierrc.toml',
    'prettier.config.js',
    'prettier.config.ts',
    'prettier.config.mjs',
    'prettier.config.mts',
    'prettier.config.cjs',
    'prettier.config.cts',
];
/** Prettier's ignore file: no copy of the formatting options, but nothing reads it once Prettier is gone. */
export const PRETTIER_IGNORE_FILES = ['.prettierignore'];
/** Whether `name` is a package only Prettier uses. */
export function isPrettierOnly(name) {
    // A scoped plugin or shareable configuration is @scope/prettier-plugin or
    // @scope/prettier-config, alone or with a -suffix
    // (@trivago/prettier-plugin-sort-imports); Prettier's own plugins are @prettier/*.
    return (name === 'prettier' ||
        name.startsWith('prettier-plugin-') ||
        name.startsWith('prettier-config-') ||
        name.startsWith('@prettier/') ||
        /^@[^/]+\/prettier-(?:config|plugin)(?:-|$)/.test(name));
}
/** Prettier, as lib/sync-removal.mjs reads a tool. Only `prettier` itself is a package other code imports. */
export const PRETTIER = {
    command: 'prettier',
    configurations: PRETTIER_CONFIGURATIONS,
    ignoreFiles: PRETTIER_IGNORE_FILES,
    configKey: 'prettier',
    isOnly: isPrettierOnly,
    mayBeImported: (name) => name === 'prettier',
};
/** What to remove of Prettier (removalPlan): its files, packages, the ones that stay, its scripts and the prettier key. */
export function prettierPlan(pkg, root, io, list = sourceFiles) {
    return removalPlan(PRETTIER, pkg, root, io, list);
}
/** `pkg` without the packages `plan.packages` names, and without its prettier key when the plan found one. */
export function withoutPrettier(pkg, plan) {
    return withoutTool(PRETTIER, pkg, plan);
}
