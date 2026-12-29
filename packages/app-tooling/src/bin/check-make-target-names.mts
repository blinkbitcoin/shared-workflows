#!/usr/bin/env node
// A make target is named for what it checks or does, never after the tool that
// does it: `check-unused`, not `check-knip`. A tool's name tells a reader
// nothing until they already know the tool; it belongs in the target's `##`
// description, where `make help` shows it beside the name.
//
//   check-make-target-names [--root DIR] [--allow TARGET=REASON ...] [--require-mise]
//
// The tools are the ones the repository pins in `.mise.toml` and the unscoped
// packages in its `package.json` (either may be absent). A scoped package is
// left out: its last segment is often a plain word like `client`
// (`@apollo/client`) rather than a tool's name. A `setup-` target installs the
// tool it names, so it is spared. Any other exception is an --allow with its
// reason, and an allowance that no longer applies is itself a failure, so the
// list cannot rot.
//
// --require-mise fails when `.mise.toml` is missing or pins no tool. Without it a
// missing file reads as no tools, which is right for a repository without mise
// and wrong for one that has it: every tool-named target would then pass.
//
// The Makefile's `include` and `-include` lines are followed to the files that
// exist, so a target defined in a shared `.mk` fragment is held to the rule too.
// The one exception is the package's own sync/app.mk: when the Makefile includes
// it, the targets it defines are spared, because their names are this package's
// (`check-expo-health` checks the Expo SDK's health) and held to the rule in
// shared-workflows, not in each app.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { isProgram } from '../lib/is-program.mts';
import { documentedTargets as documented, expandIncludes } from '../lib/makefile.mts';
import { includedSharedTargets } from '../lib/sync-files.mts';
import { answerHelp } from '../lib/usage.mts';

/** What this reads of a `package.json`. */
export interface PackageJson {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}

/** The arguments, parsed. */
export interface Options {
  root: string;
  allowed: Map<string, string>;
  requireMise: boolean;
}

/** The `##`-documented targets of a Makefile, the ones `make help` lists. */
export function documentedTargets(makefile: string): string[] {
  return documented(makefile).map(({ target }) => target);
}

/** The tools a `.mise.toml` pins: its [tools] keys, without a backend prefix. */
export function miseTools(toml: string): string[] {
  const tools = toml.split(/^\[/m).find((section) => section.startsWith('tools]')) ?? '';
  return tools
    .split('\n')
    .slice(1)
    .map((line) => line.match(/^"?([^"=\s]+)"?\s*=/)?.[1])
    .filter((name): name is string => Boolean(name))
    .map(
      (name) =>
        name
          .replace(/^[a-z]+:/, '')
          .split('/')
          .pop() as string,
    );
}

/** The unscoped package names a package.json depends on. */
export function packageNames(pkg: PackageJson): string[] {
  return Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }).filter((name) => !name.startsWith('@'));
}

/** `target (word)` for each target with a dash-separated word that is a tool's name. */
export function namedAfterTools(
  targets: string[],
  tools: string[],
  allowed: { has(target: string): boolean },
): string[] {
  const names = new Set(tools);
  return targets
    .filter((target) => !target.startsWith('setup-') && !allowed.has(target))
    .flatMap((target) => {
      const word = target.split('-').find((part) => names.has(part));
      return word ? [`${target} (${word})`] : [];
    });
}

/** `--root DIR`, each `--allow TARGET=REASON` and `--require-mise`, as `{ root, allowed, requireMise }`. */
export function parseArgs(argv: string[], cwd: string): Options {
  let root = cwd;
  let requireMise = false;
  const allowed = new Map<string, string>();
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--require-mise') {
      requireMise = true;
      continue;
    }
    const value = argv[++i];
    if (arg === '--root' && value) root = path.resolve(cwd, value);
    else if (arg === '--allow' && /^[a-zA-Z0-9_-]+=\s*\S/.test(value ?? '')) {
      const allowance = value as string;
      const at = allowance.indexOf('=');
      allowed.set(allowance.slice(0, at), allowance.slice(at + 1).trim());
    } else
      throw new Error(
        `unexpected ${[arg, value].filter(Boolean).join(' ')}: pass --root DIR, --allow TARGET=REASON and --require-mise`,
      );
  }
  return { root, allowed, requireMise };
}

const readOrNull = (file: string): string | null => {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return null;
  }
};

/** What `main` reads and writes, each replaceable in a test. */
export interface MakeTargetNamesIo {
  log?: (line: string) => void;
  error?: (line: string) => void;
  cwd?: string;
  read?: (file: string) => string | null;
}

/** Command-line entry; returns the exit code. */
export function main(
  argv: string[] = process.argv.slice(2),
  { log = console.log, error = console.error, cwd = process.cwd(), read = readOrNull }: MakeTargetNamesIo = {},
): number {
  if (answerHelp(argv, import.meta.url, log)) return 0;
  let options: Options;
  try {
    options = parseArgs(argv, cwd);
  } catch (e) {
    error(`make target names: ${(e as Error).message}`);
    return 1;
  }
  const { root, allowed, requireMise } = options;
  const makefile = expandIncludes(path.join(root, 'Makefile'), read, root);
  if (makefile === null) {
    error(`make target names: no Makefile in ${root}`);
    return 1;
  }
  const shared = includedSharedTargets(root, read);
  const targets = documentedTargets(makefile).filter((target) => !shared.has(target));
  let pkg: PackageJson = {};
  const pkgText = read(path.join(root, 'package.json'));
  if (pkgText !== null) {
    try {
      pkg = JSON.parse(pkgText) as PackageJson;
    } catch (e) {
      error(`make target names: ${path.join(root, 'package.json')} is not valid JSON: ${(e as Error).message}`);
      return 1;
    }
  }
  const mise = miseTools(read(path.join(root, '.mise.toml')) ?? '');
  if (requireMise && mise.length === 0) {
    error(`make target names: --require-mise, and ${path.join(root, '.mise.toml')} is missing or pins no tool`);
    return 1;
  }
  const tools = [...mise, ...packageNames(pkg)];
  const problems = namedAfterTools(targets, tools, allowed).map(
    (found) =>
      `${found} is named after a tool: name it for what it checks or does, and put the tool in its ## description`,
  );
  for (const target of allowed.keys()) {
    if (shared.has(target))
      problems.push(`--allow ${target} is a target of the shared sync/app.mk, which is spared; drop it`);
    else if (!targets.includes(target)) problems.push(`--allow ${target} names no documented make target; drop it`);
    else if (namedAfterTools([target], tools, new Map()).length === 0) {
      problems.push(`--allow ${target} is no longer named after a tool; drop it`);
    }
  }
  if (problems.length > 0) {
    for (const problem of problems) error(problem);
    error(`make target names: ${problems.length} problem(s)`);
    return 1;
  }
  log(`make target names ok (${targets.length} targets, ${tools.length} tools)`);
  return 0;
}

if (isProgram(import.meta.url, process.argv[1])) process.exitCode = main();
