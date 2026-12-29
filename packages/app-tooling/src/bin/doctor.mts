#!/usr/bin/env node
// Checks that this machine can build and test the app in the current
// directory, and that the app is in sync with the shared tooling at the
// commit it pins, and prints the fix for each thing that is off.
//
//   doctor [--root DIR]
//
// The requirements are this package's doctor.requirements.json: the toolchain
// an app on the baseline may need, each with the command that fixes it as its
// hint. A repository adds or replaces entries by name in its own
// doctor.requirements.json at its root, and drops one with `"skip": true`. An
// entry with `when` applies only when that file exists in the repository (the
// Ruby gems only where there is a Gemfile), one with `platform` only on that
// operating system, and one with `needs` (ios, android, or app for either)
// only as much as the app builds that platform (lib/doctor-scope.mjs): not at
// all in a repository with no such build, or for iOS off a Mac; as a warning
// when no caller in .github/workflows builds it in CI. Each entry that does
// not apply is a `skip` line saying why. Exits 1 while a required entry
// fails; an `optional` one only warns.
//
// The repository's part is sync-tooling's own check, run in-process: each
// difference is a FAIL whose fix is the sync-tooling run that makes it (with
// pnpm dlx while the app lacks this package or is on another package manager), or "by hand" for a step sync-tooling leaves to you; a
// script the app keeps as its own is a note. What else CI holds the app to is
// check-contract's, which the doctor names rather than repeats.
import { execSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { type PlatformScope, platformScope } from '../lib/doctor-scope.mts';
import { isProgram } from '../lib/is-program.mts';
import { answerHelp } from '../lib/usage.mts';
import { type Consumer, type ConsumerIo, defaultIo, readConsumer } from './check-contract.mts';
import { predates, syncFindings } from './sync-tooling.mts';

export const DEFAULTS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'doctor.requirements.json');
const SECTIONS = ['tools', 'commands', 'env'] as const;

/** A version as its major, minor and patch numbers. */
export type Version = [major: number, minor: number, patch: number];

/** What every entry of doctor.requirements.json may say, whatever its section. */
export interface RequirementEntry {
  name: string;
  /** The command that fixes it. */
  hint: string;
  /** Only where this file exists in the repository. */
  when?: string;
  /** Only on this operating system. */
  platform?: string;
  /** Only as much as the repository builds this platform. */
  needs?: keyof PlatformScope;
  optional?: boolean;
  /** In a repository's own file: drops the package's entry of this name. */
  skip?: boolean;
}

/** An entry whose command must succeed. */
export interface CommandRequirement extends RequirementEntry {
  command: string;
}

/** An entry whose command prints a version, which must be at least `minimum`. */
export interface ToolRequirement extends CommandRequirement {
  minimum: string;
}

/** What the doctor checks: versioned tools, commands that must succeed, variables that must be set. */
export interface Requirements {
  tools: ToolRequirement[];
  commands: CommandRequirement[];
  env: RequirementEntry[];
}

/** A doctor.requirements.json: any section may be left out, and a skipped entry holds only its name. */
export type RequirementsFile = { [Section in keyof Requirements]?: Partial<Requirements[Section][number]>[] };

/** What one probe found. */
export type ProbeResult = { ok: true; version?: string } | { ok: false; reason: string };

/** Runs a shell command and returns what it printed; throws when it fails, as `execSync` does. */
export type CommandRunner = (
  command: string,
  options: { encoding: 'utf8'; stdio: ['ignore', 'pipe', 'pipe'] },
) => string;

/** What sync-tooling finds of an app, as far as the doctor reads it (sync-tooling's `syncFindings`). */
export interface RepositoryFindings {
  problems: string[];
  /** The problems among them sync-tooling cannot fix. */
  manual: string[];
  notes: string[];
  appToolingMissing: boolean;
  packageManager: string;
  /** The installed version of this package, when it is older than sync-tooling. */
  predates?: string | null;
  /** This family's packages linked to a local clone. */
  linked?: { name: string; spec: string }[];
}

/** sync-tooling run with this package not installed: its own usage line (the doctor test holds the two equal). */
export const BOOTSTRAP =
  'pnpm dlx --package="github:blinkbitcoin/shared-workflows#v0&path:/packages/app-tooling" sync-tooling';

export function parseVersion(output: string): Version | null {
  const m = /(\d+)\.(\d+)(?:\.(\d+))?/.exec(output);
  if (!m) return null;
  return [Number(m[1]), Number(m[2]), Number(m[3] ?? 0)];
}

export function compareVersions(a: Version, b: Version): -1 | 0 | 1 {
  for (const i of [0, 1, 2] as const) {
    if (a[i] > b[i]) return 1;
    if (a[i] < b[i]) return -1;
  }
  return 0;
}

/** A versioned tool: found, and at least its minimum. `run` is injectable. */
export function checkTool(
  tool: Pick<ToolRequirement, 'command' | 'minimum'>,
  run: CommandRunner = execSync,
): ProbeResult {
  let output: string;
  try {
    output = run(tool.command, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (error) {
    output = (error as { stdout?: string }).stdout ?? '';
    if (!output) return { ok: false, reason: 'not found' };
  }
  const found = parseVersion(output);
  if (!found) return { ok: false, reason: `no version in its output: ${output.trim()}` };
  const minimum = parseVersion(tool.minimum) as Version;
  if (compareVersions(found, minimum) < 0) {
    return { ok: false, reason: `found ${found.join('.')}, need >= ${tool.minimum}` };
  }
  return { ok: true, version: found.join('.') };
}

/** A pass/fail probe: no version to parse, the exit status is the answer. */
export function checkCommand(entry: Pick<CommandRequirement, 'command'>, run: CommandRunner = execSync): ProbeResult {
  try {
    run(entry.command, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    return { ok: true };
  } catch (error) {
    // Whichever stream carried the message: `bundle check` writes its
    // "Could not find ..." to stderr and leaves stdout empty.
    const { stdout, stderr } = error as { stdout?: unknown; stderr?: unknown };
    const detail = [stdout, stderr].map((stream) => String(stream ?? '').trim()).find(Boolean);
    return { ok: false, reason: detail?.split('\n')[0] || 'command failed' };
  }
}

/**
 * The package's requirements with a repository's on top: an entry of the same
 * name replaces the package's, a new one is added, and `"skip": true` drops it.
 */
export function mergeRequirements(base: RequirementsFile, local: RequirementsFile = {}): Requirements {
  const merged: RequirementsFile = {};
  for (const section of SECTIONS) {
    const byName = new Map((base[section] ?? []).map((entry) => [entry.name, entry]));
    for (const entry of local[section] ?? []) byName.set(entry.name, entry);
    merged[section] = [...byName.values()].filter((entry) => !entry.skip);
  }
  // Every section is there now, and what is left of it is not a skip, so it is whole.
  return merged as Requirements;
}

/** One requirements file, parsed. */
function readFile(file: string): RequirementsFile {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as RequirementsFile;
  } catch (error) {
    throw new Error(`${file}: ${(error as Error).message}`, { cause: error });
  }
}

/** The requirements for the repository at `root`. A malformed file throws, naming it. */
export function readRequirements(root: string, { defaults = DEFAULTS }: { defaults?: string } = {}): Requirements {
  const local = path.join(root, 'doctor.requirements.json');
  return mergeRequirements(readFile(defaults), existsSync(local) ? readFile(local) : {});
}

/** Where a finding's fix goes: a line of its own under it, so the command reads at a glance. */
const FIX = '\n      fix: ';

/** The command that applies sync-tooling's findings in this app, given how it can run there. */
export function syncFix(
  findings: Pick<RepositoryFindings, 'appToolingMissing' | 'packageManager' | 'predates'>,
): string {
  if (findings.appToolingMissing) return BOOTSTRAP;
  // A copy pinned before sync-tooling has none for pnpm exec to find: re-pin
  // with the README's command (the note line under the findings says why).
  if (findings.predates) return BOOTSTRAP;
  // pnpm exec refuses a project whose packageManager names another manager.
  // Never `npx sync-tooling`: the package is installed from a git spec, so in
  // such an app npx would fetch the unrelated public npm name and run it.
  // sync-tooling moves the app to pnpm, so the bootstrap is the right start.
  if (findings.packageManager !== 'pnpm') return BOOTSTRAP;
  return 'pnpm exec sync-tooling';
}

/**
 * Why `entry` does not apply here, or null when it does: the platform its
 * `needs` names is not built here, it is for another operating system, or the
 * file its `when` names is absent.
 */
function skipReason(
  entry: RequirementEntry,
  { root, platform, exists, scope }: Required<Pick<CheckOptions, 'root' | 'platform' | 'exists' | 'scope'>>,
): string | null {
  if (entry.needs && scope[entry.needs].level === 'skip') return scope[entry.needs].reason;
  if (entry.platform && entry.platform !== platform) return `checked on ${entry.platform} only`;
  if (entry.when && !exists(path.join(root, entry.when))) return `no ${entry.when} in this repository`;
  return null;
}

/** What `check` assumes with no scope: every platform required. */
export const EVERYTHING: PlatformScope = {
  ios: { level: 'required', reason: '' },
  android: { level: 'required', reason: '' },
  app: { level: 'required', reason: '' },
};

/** What `check` touches outside itself, and what it holds the requirements to. */
export interface CheckOptions {
  root?: string;
  platform?: string;
  env?: NodeJS.ProcessEnv;
  run?: CommandRunner;
  write: (text: string) => unknown;
  exists?: (file: string) => boolean;
  scope?: PlatformScope;
  syncFindings?: ((root: string) => RepositoryFindings | null) | null;
}

/**
 * The doctor itself; returns the exit code. Everything it touches is
 * injectable, so a test decides what is installed, what is set, which files
 * the repository has and what it builds (`scope`, lib/doctor-scope.mts).
 */
export function check(
  req: Requirements,
  {
    root = '.',
    platform = process.platform,
    env = process.env,
    run = execSync,
    write,
    exists = existsSync,
    scope = EVERYTHING,
    syncFindings: findingsOf = null,
  }: CheckOptions,
): number {
  const entries: { entry: RequirementEntry; label: string; probe: () => ProbeResult }[] = [
    ...req.tools.map((entry) => ({ entry, label: entry.name, probe: () => checkTool(entry, run) })),
    ...req.commands.map((entry) => ({ entry, label: entry.name, probe: () => checkCommand(entry, run) })),
    ...req.env.map((entry) => ({
      entry,
      label: `$${entry.name}`,
      probe: (): ProbeResult =>
        env[entry.name] ? { ok: true, version: `=${env[entry.name]}` } : { ok: false, reason: 'is not set' },
    })),
  ];
  let failures = 0;
  for (const { entry, label, probe } of entries) {
    const skipped = skipReason(entry, { root, platform, exists, scope });
    if (skipped !== null) {
      write(`skip  ${label}: ${skipped}\n`);
      continue;
    }
    const result = probe();
    if (result.ok) {
      // A tool's version follows a space, a variable's value its `=`.
      const shown =
        result.version === undefined ? '' : result.version.startsWith('=') ? result.version : ` ${result.version}`;
      write(`ok    ${label}${shown}\n`);
      continue;
    }
    // "$ANDROID_HOME is not set", "adb: not found".
    const why = label.startsWith('$') ? ` ${result.reason}` : `: ${result.reason}`;
    const needed = entry.needs ? scope[entry.needs] : null;
    const optionalHere = needed?.level === 'optional' ? ` (${needed.reason})` : null;
    if (entry.optional || optionalHere !== null) {
      write(`warn  ${label}${why}${optionalHere ?? ''}${FIX}${entry.hint}\n`);
    } else {
      failures++;
      write(`FAIL  ${label}${why}${FIX}${entry.hint}\n`);
    }
  }
  // syncFindings reads the repository's findings; only main passes it, so a
  // test of the machine's checks alone leaves it out.
  const findings = findingsOf?.(root);
  if (findings) {
    const fix = syncFix(findings);
    for (const problem of findings.problems) {
      write(
        `FAIL  ${problem}${FIX}${findings.manual.includes(problem) ? 'by hand (sync-tooling cannot make this change)' : fix}\n`,
      );
    }
    for (const dep of findings.linked ?? []) {
      failures++;
      write(
        `FAIL  ${dep.name} is linked to a local clone (${dep.spec}), which installs on this machine only${FIX}run sync-tooling without --from to pin a shared-workflows commit\n`,
      );
    }
    if (findings.problems.length === 0 && (findings.linked ?? []).length === 0)
      write('ok    in sync with the shared tooling\n');
    if (findings.predates) write(`note  ${predates(findings.predates, 'v0')}${FIX}${BOOTSTRAP}\n`);
    for (const note of findings.notes) write(`note  ${note}\n`);
    failures += findings.problems.length;
    write('\nEverything else CI holds this repository to: pnpm exec check-contract\n');
  }
  if (failures > 0) {
    write(`\n${failures} problem(s). Fix them and run the doctor again.\n`);
    return 1;
  }
  write('\nAll good.\n');
  return 0;
}

/**
 * What the repository at `root` builds, for `check`: lib/doctor-scope.mts over
 * what check-contract reads of it. One it cannot read has every tool checked,
 * and sync-tooling's findings say why it cannot.
 */
export function repositoryScope(
  root: string,
  { platform = process.platform, repositoryIo = defaultIo }: { platform?: string; repositoryIo?: ConsumerIo } = {},
): PlatformScope {
  let consumer: Consumer | null;
  try {
    consumer = readConsumer(root, repositoryIo);
  } catch {
    consumer = null;
  }
  return platformScope(consumer, { platform, exists: repositoryIo.exists, read: repositoryIo.read });
}

/** What `main` touches outside itself: `check`'s options, and what it reads them with. */
export interface DoctorOptions extends Omit<Partial<CheckOptions>, 'root'> {
  cwd?: string;
  error?: (line: string) => unknown;
  /** The requirements file read before the repository's own. */
  defaults?: string;
  repositoryIo?: ConsumerIo;
}

/** Command-line entry; returns the exit code. */
export function main(
  argv = process.argv.slice(2),
  {
    cwd = process.cwd(),
    write = (text) => process.stdout.write(text),
    error = console.error,
    ...io
  }: DoctorOptions = {},
): number {
  if (answerHelp(argv, import.meta.url, (text: string) => write(`${text}\n`))) return 0;
  let root = cwd;
  if (argv.length === 2 && argv[0] === '--root') root = path.resolve(cwd, argv[1] as string);
  else if (argv.length > 0) {
    error('usage: doctor [--root DIR]');
    return 2;
  }
  let req: Requirements;
  try {
    req = readRequirements(root, io);
  } catch (e) {
    error(`doctor: ${(e as Error).message}`);
    return 2;
  }
  return check(req, { root, write, syncFindings, scope: repositoryScope(root, io), ...io });
}

if (isProgram(import.meta.url, process.argv[1])) process.exitCode = main();
