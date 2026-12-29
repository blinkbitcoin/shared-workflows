// The package.json scripts sync-tooling gives an app.

/**
 * The shared command of every script the contract requires. Each runs a
 * program or check this package ships or a pinned tool, so an app that keeps
 * these keeps no command of its own. check:ci alone is a make target: the
 * shared Makefile include runs the CI lint together with the checks around it.
 * check:types runs TypeScript 7 through the @typescript/native alias by path:
 * the app keeps TypeScript 6 as `typescript` for the tools that import its
 * JavaScript API (Expo, Jest), and both packages install a `tsc` command.
 */
export const SHARED_SCRIPTS: Record<string, string> = {
  'check:types': 'node node_modules/@typescript/native/bin/tsc --noEmit',
  'check:lint': 'biome lint . && oxlint --deny-warnings .',
  'check:format': 'biome format .',
  'check:unused': 'knip',
  'check:spell': 'typos',
  'check:docs': 'check-docs',
  'check:licenses': 'check-licenses',
  'check:expo-health': 'bash node_modules/@blinkbitcoin/app-tooling/checks/expo-health.sh',
  'check:audit': 'pnpm audit --audit-level=high --prod && check-lockfile',
  'check:ci': 'make check-ci',
  'check:secrets': 'bash node_modules/@blinkbitcoin/app-tooling/checks/secrets.sh',
  'check:generated': 'bash node_modules/@blinkbitcoin/app-tooling/checks/generated.sh',
  'check:prebuild': 'check-prebuild',
  'check:release': 'check-release',
  'test:app': 'test-app',
  'test:coverage': 'jest --coverage && check-coverage-empty',
  'test:scripts': 'test-scripts',
  'build:web': 'build-web',
  'test:e2e:web': 'playwright test',
};

/**
 * The shared command of a script no workflow calls, which sync-tooling's ESLint
 * and Prettier rewrite (scriptsRunning below) gives an app whose own copy ran
 * one of them.
 * fix:lint fixes with both linters as check:lint checks with both, with the
 * same paths and flags: Biome's `check --write` applies its safe fixes, the
 * formatting and the import order, and oxlint's `--fix` "fixes as many issues
 * as possible; only unfixed issues are reported" (`oxlint --help`, 1.95.0).
 */
export const SHARED_FIX_SCRIPTS: Record<string, string> = {
  'fix:lint': 'biome check --write . && oxlint --fix --deny-warnings .',
};

/** The shared command for the script `name`, from either table, or undefined. */
export function sharedCommand(name: string): string | undefined {
  if (Object.hasOwn(SHARED_SCRIPTS, name)) return SHARED_SCRIPTS[name];
  if (Object.hasOwn(SHARED_FIX_SCRIPTS, name)) return SHARED_FIX_SCRIPTS[name];
  return undefined;
}

/** A command that runs `tool`: its name as a word, alone or at the end of a path. */
const calls = (tool: string) => new RegExp(`(?:^|[\\s/])${tool}(?=\\s|$)`);
/** What separates the commands of a script, captured so the rest keep theirs. */
const SEPARATOR = /(\s*(?:&&|\|\||;)\s*)/;

/**
 * `command` without the commands in it that run `tool` (eslint, prettier), the
 * rest joined by the separator (`&&`, `||` or `;`) each had before it; '' when
 * nothing else is left.
 */
export function withoutCalls(command: string, tool: string): string {
  const runs = calls(tool);
  const parts = command.split(SEPARATOR);
  const kept: string[] = [];
  for (let index = 0; index < parts.length; index += 2) {
    if (runs.test(parts[index] as string)) continue;
    if (kept.length > 0) kept.push(parts[index - 1] as string);
    kept.push(parts[index] as string);
  }
  return kept.join('').trim();
}

/** A script that runs a removed tool; `want` is null when the script goes. */
export interface ScriptChange {
  name: string;
  have: string;
  want: string | null;
}

/**
 * The app's scripts that run `tool`, a tool sync-tooling removes, as
 * `{ name, have, want }`: `want` is the shared command for that name (a
 * required script's, or fix:lint's), else the script without its `tool`
 * commands, or null when it runs nothing else and goes. A script that still
 * runs a removed tool would fail once the tool is gone, and knip reports its
 * binary unlisted.
 */
export function scriptsRunning(scripts: Record<string, string> | undefined = {}, tool: string): ScriptChange[] {
  const runs = calls(tool);
  return Object.entries(scripts)
    .filter(([, command]) => command.split(SEPARATOR).some((part) => runs.test(part)))
    .map(([name, have]) => ({ name, have, want: sharedCommand(name) ?? (withoutCalls(have, tool) || null) }));
}

/** `scripts` with each of `changed` (scriptsRunning) set to what it wants, or removed when that is null. */
export function withScripts(
  scripts: Record<string, string> | undefined,
  changed: readonly Pick<ScriptChange, 'name' | 'want'>[],
): Record<string, string> {
  const out = { ...scripts };
  for (const { name, want } of changed) {
    if (want === null) delete out[name];
    else out[name] = want;
  }
  return out;
}
