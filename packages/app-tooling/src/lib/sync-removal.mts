// What sync-tooling removes of a tool another one replaces in this family:
// ESLint, which oxlint and Biome replace (lib/sync-eslint.mts), and Prettier,
// which Biome replaces (lib/sync-prettier.mts). An app that keeps such a tool's
// configuration and packages has an editor that still finds and runs it, and a
// knip that reports the packages unused. Each tool is a description, and this
// module reads the app through it: the configuration and ignore files, the
// configuration key in package.json, the packages only the tool uses, and the
// scripts that still run it (lib/sync-scripts.mts).
//
// Some of a tool's packages other code imports too: `globals` in a browser
// script, a TypeScript ESLint parser in a codegen script, `prettier` in a
// script that formats what it writes. Such a package stays while a file other
// than the tool's own configuration imports it.
import { type Dirent, readdirSync } from 'node:fs';
import path from 'node:path';
import type { DependencyField } from './pin.mts';
import type { PackageJson } from './sync-dependencies.mts';
import { type ScriptChange, scriptsRunning } from './sync-scripts.mts';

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
  packages: { name: string; field: DependencyField }[];
  kept: { name: string; files: string[] }[];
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

const FIELDS: readonly DependencyField[] = ['dependencies', 'devDependencies'];
const SOURCE = /\.(?:[cm]?[jt]s|[jt]sx)$/;
/** Directories no app source lives in: installed packages, native projects and build output. */
const SKIPPED = new Set(['node_modules', 'ios', 'android', 'dist', 'build', 'coverage']);

/** The app's source files under `root`, relative to it, outside node_modules, native and output directories and dot directories. */
export function sourceFiles(root: string, dir = ''): string[] {
  let entries: Dirent[];
  try {
    entries = readdirSync(path.join(root, dir), { withFileTypes: true });
  } catch {
    return [];
  }
  const files: string[] = [];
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

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Whether `text` imports `name` or a subpath of it, in any form: import, export from, import() or require(). */
const importsPackage = (text: string, name: string) =>
  new RegExp(
    `(?:\\bfrom\\s*|\\bimport\\s*\\(\\s*|\\brequire\\s*\\(\\s*|^\\s*import\\s+)['"]${escapeRegExp(name)}(?:/[^'"]*)?['"]`,
    'm',
  ).test(text);

/**
 * What to remove of `tool`, as `{ files, packages, kept, scripts, configKey }`:
 * the configuration and ignore files the app holds, each package only the tool
 * uses with the package.json field it is in (`{ name, field }`), the ones a
 * file outside the tool's configuration imports, which stay, as
 * `{ name, files }` (empty when none do), the scripts that run the tool
 * (scriptsRunning), and whether package.json holds the tool's configuration
 * key. `list(root)` names the app's source files.
 */
export function removalPlan(
  tool: RemovedTool,
  pkg: PackageJson,
  root: string,
  io: RemovalIo,
  list: ListSources = sourceFiles,
): RemovalPlan {
  const files = [...tool.configurations, ...tool.ignoreFiles].filter((name) => io.exists(path.join(root, name)));
  const candidates = [
    ...new Set(
      FIELDS.flatMap((field) =>
        Object.keys(pkg[field] ?? {}).filter((name) => tool.isOnly(name) && tool.mayBeImported(name)),
      ),
    ),
  ];
  // The tree is read only when there is such a package to keep or drop.
  const texts =
    candidates.length === 0
      ? []
      : list(root)
          .filter((file) => !tool.configurations.includes(file))
          .map((file) => ({ file, text: io.read(path.join(root, file)) ?? '' }));
  const kept = candidates
    .map((name) => ({ name, files: texts.filter(({ text }) => importsPackage(text, name)).map(({ file }) => file) }))
    .filter(({ files: importers }) => importers.length > 0);
  const keptNames = new Set(kept.map(({ name }) => name));
  const packages: RemovalPlan['packages'] = [];
  for (const field of FIELDS) {
    for (const name of Object.keys(pkg[field] ?? {})) {
      if (tool.isOnly(name) && !keptNames.has(name)) packages.push({ name, field });
    }
  }
  return {
    files,
    packages,
    kept,
    scripts: scriptsRunning(pkg.scripts, tool.command),
    configKey: Object.hasOwn(pkg, tool.configKey),
  };
}

/**
 * `pkg` without the packages `plan.packages` names, and without the tool's
 * configuration key when the plan found one.
 */
export function withoutTool(
  tool: RemovedTool,
  pkg: PackageJson,
  plan: Pick<RemovalPlan, 'packages' | 'configKey'>,
): PackageJson {
  const out = { ...pkg };
  for (const { name, field } of plan.packages) {
    const left = { ...out[field] };
    delete left[name];
    out[field] = left;
  }
  if (plan.configKey) delete out[tool.configKey];
  return out;
}
