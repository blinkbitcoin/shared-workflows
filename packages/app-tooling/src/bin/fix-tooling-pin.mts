#!/usr/bin/env node
// Point every package this family ships at the commit the workflows pin, and
// relock. Run it on a Dependabot pin bump: Dependabot moves the `uses:` pins and
// cannot move a git dependency with them, so the contract's `one-pin` row stays
// red until this runs. Then it runs sync-tooling from the package just installed,
// so the shared npm versions and scripts of the new commit come in the same
// change (the contract's dev-dependency-pins row is red until they do).
//
//   fix-tooling-pin [--root DIR]   (default: the working directory)
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { isProgram } from '../lib/is-program.mts';
import { type Caller, pinProblems, sharedDeps, specFor, workflowsPin } from '../lib/pin.mts';
import type { PackageJson } from '../lib/sync-dependencies.mts';
import { answerHelp } from '../lib/usage.mts';

/** The consumer's workflow files, as `[{ name, text }]`. */
export function readCallers(root: string): Caller[] {
  const dir = path.join(root, '.github', 'workflows');
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  return names
    .filter((name) => name.endsWith('.yml') || name.endsWith('.yaml'))
    .toSorted()
    .map((name) => ({ name, text: readFileSync(path.join(dir, name), 'utf8') }));
}

/** What main runs its commands with, execFileSync's part it uses. */
export type Exec = (command: string, args: string[], options: { cwd: string; stdio: 'inherit' }) => unknown;

/** The effects main has, each replaceable in a test. */
export interface FixToolingPinEffects {
  cwd?: string;
  log?: (line: string) => void;
  error?: (line: string) => void;
  exec?: Exec;
}

function readOrNull(file: string): string | null {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

/** `{ root }` from the arguments, or `{ error }`. */
export function parseArgs(
  argv: string[],
  cwd: string,
): { root: string; error?: undefined } | { error: string; root?: undefined } {
  if (argv.length === 0) return { root: cwd };
  if (argv[0] === '--root' && argv.length === 2) return { root: path.resolve(cwd, argv[1] as string) };
  return { error: 'usage: fix-tooling-pin [--root DIR]' };
}

/** Command-line entry; returns the exit code. */
export function main(
  argv: string[] = [],
  { cwd = process.cwd(), log = console.log, error = console.error, exec = execFileSync }: FixToolingPinEffects = {},
): number {
  if (answerHelp(argv, import.meta.url, log)) return 0;
  const args = parseArgs(argv, cwd);
  if (args.error !== undefined) {
    error(args.error);
    return 2;
  }
  const { root } = args;
  const callers = readCallers(root);
  const { pin, problems } = workflowsPin(callers);
  if (pin === null) {
    for (const problem of problems) error(problem);
    return 1;
  }
  const file = path.join(root, 'package.json');
  const text = readOrNull(file);
  if (text === null) {
    error(`no package.json in ${root}`);
    return 1;
  }
  const pkg = JSON.parse(text) as PackageJson;
  const deps = sharedDeps(pkg).filter((dep) => dep.dir !== null);
  if (deps.length === 0) {
    error(`package.json takes no package from shared-workflows as github:...#<sha>&path:/packages/<name>`);
    return 1;
  }
  for (const dep of deps) (pkg[dep.field] as Record<string, string>)[dep.name] = specFor(pin, dep.dir as string);
  writeFileSync(file, `${JSON.stringify(pkg, null, 2)}\n`);
  try {
    exec('pnpm', ['install'], { cwd: root, stdio: 'inherit' });
  } catch {
    error(
      `pnpm install failed at the new pin: see its output above, fix what it names, and run fix-tooling-pin again (package.json already holds the new pin)`,
    );
    return 1;
  }
  // pnpm exec, not an import: the sync-tooling that knows the new commit's versions
  // is the one pnpm just installed, not the one running this.
  try {
    exec('pnpm', ['exec', 'sync-tooling', '--root', root], { cwd: root, stdio: 'inherit' });
  } catch {
    error('sync-tooling failed at the new pin: see its output above');
    return 1;
  }
  const left = pinProblems({ callers, pkg, lockfile: readOrNull(path.join(root, 'pnpm-lock.yaml')) });
  if (left.length > 0) {
    for (const problem of left) error(problem);
    return 1;
  }
  log(`${deps.map((dep) => dep.name).join(', ')} at the workflows pin, ${pin}`);
  return 0;
}

if (isProgram(import.meta.url, process.argv[1])) process.exitCode = main(process.argv.slice(2));
