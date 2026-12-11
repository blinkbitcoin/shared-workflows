// oxlint and Biome replace ESLint in this family (docs/decisions/0001): the
// oxlint preset carries Expo's ESLint rules over, and Biome keeps the rest. An
// app that still holds an ESLint configuration and ESLint's packages lints
// with nothing that reads them, and knip reports the packages unused. This
// module is what sync-tooling reads to remove them: the configuration files,
// the packages only ESLint uses, and the app's scripts that still run eslint,
// which would fail once it is gone (and knip reports its binary unlisted).
//
// eslint-plugin-expo stays: the oxlint preset loads it as a JavaScript plugin.
// `globals` stays when a file other than the ESLint configuration imports it.
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { sharedCommand } from './sync-scripts.mjs';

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
export function isEslintOnly(name) {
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

const SOURCE = /\.(?:[cm]?[jt]s|[jt]sx)$/;
/** Directories no app source lives in: installed packages, native projects and build output. */
const SKIPPED = new Set(['node_modules', 'ios', 'android', 'dist', 'build', 'coverage']);

/** The app's source files under `root`, relative to it, outside node_modules, native and output directories and dot directories. */
export function sourceFiles(root, dir = '') {
  let entries;
  try {
    entries = readdirSync(path.join(root, dir), { withFileTypes: true });
  } catch {
    return [];
  }
  const files = [];
  for (const entry of entries) {
    const relative = path.posix.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!entry.name.startsWith('.') && !SKIPPED.has(entry.name)) files.push(...sourceFiles(root, relative));
    } else if (SOURCE.test(entry.name)) {
      files.push(relative);
    }
  }
  return files;
}

/**
 * The ESLint-only packages other code may also import: `globals` (a browser or
 * worker script's environment), and the TypeScript ESLint packages (a codegen or
 * AST script's parser). Each stays while a file other than the ESLint
 * configuration imports it.
 */
const mayBeImported = (name) => name === 'globals' || name === 'typescript-eslint' || name.startsWith('@typescript-eslint/');

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Whether `text` imports `name` or a subpath of it, in any form: import, export from, import() or require(). */
const importsPackage = (text, name) =>
  new RegExp(`(?:\\bfrom\\s*|\\bimport\\s*\\(\\s*|\\brequire\\s*\\(\\s*|^\\s*import\\s+)['"]${escapeRegExp(name)}(?:/[^'"]*)?['"]`, 'm').test(text);

/** A command that runs ESLint: `eslint` as a word, alone or at the end of a path. */
const CALLS_ESLINT = /(?:^|[\s/])eslint(?=\s|$)/;
/** What separates the commands of a script, captured so the rest keep theirs. */
const SEPARATOR = /(\s*(?:&&|\|\||;)\s*)/;

/**
 * `command` without the commands in it that run ESLint, the rest joined by the
 * separator (`&&`, `||` or `;`) each had before it; '' when nothing else is left.
 */
export function withoutEslintCalls(command) {
  const parts = command.split(SEPARATOR);
  const kept = [];
  for (let index = 0; index < parts.length; index += 2) {
    if (CALLS_ESLINT.test(parts[index])) continue;
    if (kept.length > 0) kept.push(parts[index - 1]);
    kept.push(parts[index]);
  }
  return kept.join('').trim();
}

/**
 * The app's scripts that run ESLint, as `{ name, have, want }`: `want` is the
 * shared command for that name (lib/sync-scripts.mjs: a required script's, or
 * fix:lint's), else the script without its ESLint commands, or null when it
 * runs nothing else and goes.
 */
export function eslintScripts(scripts = {}) {
  return Object.entries(scripts)
    .filter(([, command]) => command.split(SEPARATOR).some((part) => CALLS_ESLINT.test(part)))
    .map(([name, have]) => ({ name, have, want: sharedCommand(name) ?? (withoutEslintCalls(have) || null) }));
}

/** `scripts` with each of `changed` (eslintScripts) set to what it wants, or removed when that is null. */
export function withEslintScripts(scripts, changed) {
  const out = { ...scripts };
  for (const { name, want } of changed) {
    if (want === null) delete out[name];
    else out[name] = want;
  }
  return out;
}

/**
 * What to remove, as `{ files, packages, kept, scripts, configKey }`:
 * the ESLint configuration and ignore files the app holds, each ESLint-only package with the
 * package.json field it is in (`{ name, field }`), the ESLint-only packages a
 * file outside the ESLint configuration imports, which stay, as
 * `{ name, files }` (empty when none do), the scripts that run ESLint
 * (eslintScripts), and whether package.json holds an eslintConfig.
 * `list(root)` names the app's source files.
 */
export function eslintPlan(pkg, root, io, list = sourceFiles) {
  const files = [...ESLINT_CONFIGURATIONS, ...ESLINT_IGNORE_FILES].filter((name) => io.exists(path.join(root, name)));
  const candidates = [
    ...new Set(['dependencies', 'devDependencies'].flatMap((field) => Object.keys(pkg[field] ?? {}).filter((name) => isEslintOnly(name) && mayBeImported(name)))),
  ];
  // The tree is read only when there is such a package to keep or drop.
  const texts =
    candidates.length === 0
      ? []
      : list(root)
          .filter((file) => !ESLINT_CONFIGURATIONS.includes(file))
          .map((file) => ({ file, text: io.read(path.join(root, file)) ?? '' }));
  const kept = candidates
    .map((name) => ({ name, files: texts.filter(({ text }) => importsPackage(text, name)).map(({ file }) => file) }))
    .filter(({ files: importers }) => importers.length > 0);
  const keptNames = new Set(kept.map(({ name }) => name));
  const packages = [];
  for (const field of ['dependencies', 'devDependencies']) {
    for (const name of Object.keys(pkg[field] ?? {})) {
      if (isEslintOnly(name) && !keptNames.has(name)) packages.push({ name, field });
    }
  }
  return { files, packages, kept, scripts: eslintScripts(pkg.scripts), configKey: Object.hasOwn(pkg, 'eslintConfig') };
}

/** `pkg` without the packages `plan.packages` names. */
export function withoutEslint(pkg, plan) {
  const out = { ...pkg };
  for (const { name, field } of plan.packages) {
    out[field] = { ...out[field] };
    delete out[field][name];
  }
  if (plan.configKey) delete out.eslintConfig;
  return out;
}
