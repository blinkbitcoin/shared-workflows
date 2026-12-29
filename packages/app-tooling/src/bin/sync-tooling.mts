#!/usr/bin/env node
// Bring an app's package.json to what this package shares, then install: the
// first run sets an app up, and every run after it is the update.
//
//   sync-tooling [--root DIR] [--native-stack expo|bare] [--ref REF | --from DIR] [--check] [--no-install]
//
// In a repository that has none of it yet, run it without installing anything:
//
//   pnpm dlx --package="github:blinkbitcoin/shared-workflows#v0&path:/packages/app-tooling" sync-tooling
//
// An app on npm, yarn or bun is moved to pnpm first: packageManager set,
// workspaces into pnpm-workspace.yaml, the unambiguous npm and yarn calls in its
// scripts made pnpm's, the lockfile converted with `pnpm import` (which keeps
// every resolved version), then the old lockfile and node_modules removed; what
// needs a human is a note (lib/sync-package-manager.mjs). An app without this
// package then gets it at the commit its own workflows already call
// shared-workflows at (`uses: ...@<ref>`), so the package and the workflows are
// one commit, as check-contract's one-pin row asks: a full SHA as it is, with no
// request to GitHub, a tag or branch looked up with git ls-remote, and v0 in an
// app whose workflows call none. Workflows that call two refs stop the run
// (exit 2), naming each. --ref REF pins REF instead, and re-pins an app that
// has the package; when the workflows call another commit, the run names each
// call to move to it. After the install the run goes on in the installed copy,
// so the work is always done by the pinned version. CI callers it creates in an
// app with none call that same commit, with its release tag; with no release
// tag there, they keep the starters' pin, a release commit with its # vX.Y.Z.
//
// --from DIR takes the package from a local shared-workflows clone or worktree
// instead (link:<DIR>/packages/app-tooling), with no git ls-remote and no
// request to GitHub, to try an unreleased, unpushed app-tooling in an app. A
// link installs on one machine only: doctor and check-contract fail on it, and
// a run without --from replaces it with the pin above. --from and --ref do not
// go together.
//
// It writes two things into package.json. The npm packages the shared checks
// need, at the exact versions sync/dev-dependencies/package.json pins (Dependabot
// moves that file here, so an app moves only with the shared-workflows pin);
// and, for each script the contract requires and the app lacks, the shared
// command. A script the app has is the app's: one that differs from the shared
// command is named, never rewritten. For an Expo app the packages tied to its
// SDK (jest-expo, typescript, @types/react, @expo/fingerprint) are added with
// `expo install`, which picks the version that SDK expects, and left alone once
// there.
//
// The platform versions (versions.json platforms: the latest Xcode, iOS SDK and
// Android SDK, and the latest iOS as the minimum) reach the app's own files: a
// bare app's Gradle, Podfile and Xcode project are raised to them, and an Expo
// app gets expo-build-properties, which its app.config applies through the
// expo/platform-versions preset (lib/sync-platform-files.mjs).
//
// Which packages and scripts apply is the contract's own rule: the stack
// (lib/native-stack.mjs, or --native-stack) and the profiles the app's workflows call,
// checks and unit when it calls none yet.
//
// oxlint and Biome replace ESLint, so an ESLint configuration (eslint.config.*
// or a legacy .eslintrc*, with .eslintignore and package.json's eslintConfig)
// is deleted and the packages only ESLint uses dropped from package.json;
// eslint-plugin-expo stays for the oxlint preset, and globals and the
// TypeScript ESLint packages stay while another file imports them
// (lib/sync-eslint.mjs). Biome formats, so a Prettier configuration
// (.prettierrc, its .json, .json5, .yaml, .yml, .toml and JavaScript and
// TypeScript forms, or prettier.config.*, with .prettierignore and
// package.json's prettier key) is deleted the same way, and prettier, its
// plugins and shareable configurations dropped; prettier stays while another
// file imports it (lib/sync-prettier.mjs). A script that still runs eslint or
// prettier takes the shared command of its name, or loses those commands when
// there is none, or goes when nothing is left (lib/sync-scripts.mjs).
//
// A new ci.yml has no E2E job while .maestro/ holds no flow, and a run ends with
// the next steps the app as it now is asks for: variables, secrets, repository
// settings, a Maestro flow, the release files, then doctor and check-contract
// (lib/sync-next-steps.mjs). --check prints no steps: it is the gate.
//
// Exit codes: 0 once the sync is applied, even with steps left for a human
// (the last line says "done: N steps left", or "in sync"); 1 on a failure, and
// under --check on anything it would change; 2 on a bad argument (an option
// with no value among them) and on workflows that call two refs. --check
// changes nothing; a script that differs is a note, not a failure. The doctor
// reports the same findings (syncFindings), so the two never disagree.
// --no-install writes the files and installs nothing, not even the package it
// adds, and this run goes on itself; the steps it leaves say what to install.
// fix-tooling-pin runs this (with an install) after it moves the pin, so the
// change that moves shared-workflows brings the versions with it.
import { type ExecFileSyncOptions, execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { isProgram } from '../lib/is-program.mts';
import {
  type CallerPin,
  callerPins,
  type DependencyField,
  type FamilyDependency,
  isCommit,
  linkedDeps,
  linkSpec,
  refFromRemote,
  SHARED,
  sharedDeps,
  specFor,
} from '../lib/pin.mts';
import {
  applyDevDependencies,
  type DevDependencies,
  type Drift,
  describeDevDependencyDrift,
  devDependencyDrift,
  type PackageJson,
  readDevDependencies,
  wantedDevDependencies,
  wantedExpoPackages,
} from '../lib/sync-dependencies.mts';
import { ESLINT_IGNORE_FILES, eslintPlan, withoutEslint } from '../lib/sync-eslint.mts';
import {
  atRef,
  existingRef,
  type Gates,
  gitignoreMissing,
  gitignoreWith,
  installsHooks,
  loopingScripts,
  MAKE_INCLUDE,
  type MakefileSynced,
  type MiseSynced,
  makeBlock,
  makefileSynced,
  miseSynced,
  PREPARE,
  starter,
  type WantedFile,
  wantedCallers,
  wantedFiles,
  withoutE2e,
} from '../lib/sync-files.mts';
import { flowsDirectory, nextSteps } from '../lib/sync-next-steps.mts';
import {
  type MigrationPlan,
  migratedPackage,
  migrationNotes,
  migrationPlan,
  workspaceYaml,
} from '../lib/sync-package-manager.mts';
import { type PlatformPlan, platformFilesPlan } from '../lib/sync-platform-files.mts';
import { PRETTIER_IGNORE_FILES, prettierPlan, withoutPrettier } from '../lib/sync-prettier.mts';
import type { RemovalPlan } from '../lib/sync-removal.mts';
import { type ScriptChange, SHARED_SCRIPTS, sharedCommand, withScripts } from '../lib/sync-scripts.mts';
import { tsconfigManual } from '../lib/sync-tsconfig.mts';
import { WORKSPACE, type WorkspaceBuilds, workspaceWithBuilds } from '../lib/sync-workspace.mts';
import { answerHelp } from '../lib/usage.mts';
import {
  activeProfiles,
  type Caller,
  type CheckedConsumer,
  type Consumer,
  type ConsumerIo,
  type Contract,
  callerInputs,
  callersUse,
  check,
  defaultIo,
  type Finding,
  type Interfaces,
  type Requirement,
  readConsumer,
  readContract,
  readInterfaces,
  resolved,
} from './check-contract.mts';

const PACKAGE = '@blinkbitcoin/app-tooling';
const PACKAGE_DIR = '/packages/app-tooling';
/** The config plugin withPlatformVersions adds to an Expo app's configuration. */
const BUILD_PROPERTIES = 'expo-build-properties';

/** How a command is run: execFileSync, or a test's fake of it. */
export type Exec = (command: string, args: string[], options: ExecFileSyncOptions) => unknown;

/** What a run does to the world, each replaceable in a test. */
interface Effects {
  exec: Exec;
  write: (file: string, text: string) => void;
  log: (line: string) => void;
  error: (line: string) => void;
  io: ConsumerIo;
  devDependencies: DevDependencies;
}

/** The effects main takes, every one optional, and what it reads of this package. */
export type MainEffects = Partial<Effects> & {
  cwd?: string;
  contract?: Contract;
  interfaces?: Interfaces;
};

/** The arguments of a run, as parseArgs reads them. */
export interface Args {
  root: string;
  nativeStack: string;
  ref: string | null;
  from: string | null;
  checkOnly: boolean;
  install: boolean;
  error?: undefined;
}

/** Where to pin this package, or why there is no one commit (pinSource). */
export type PinSource =
  { ref: string; source: '--ref' | 'workflows' | 'default'; pins: CallerPin[]; error?: undefined } | { error: string };

/** A file the run creates; `caller` marks a CI caller. */
export interface PlannedFile extends WantedFile {
  text: string;
  caller?: true;
}

/** A script that loops through sync/app.mk; `want` is null when there is no shared command. */
export interface Loop {
  name: string;
  have: string;
  want: string | null;
}

/** What sync-tooling would change in an app, as plan gives it. */
export interface SyncPlan {
  missingScripts: Record<string, string>;
  scriptsWithoutSharedCommand: string[];
  differing: { name: string; have: string; want: string }[];
  drift: Drift[];
  missingExpoPackages: string[];
  packagesNotInstalled: string[];
  files: PlannedFile[];
  gitignore: string[];
  mise: MiseSynced | null;
  hooksNotInstalled: boolean;
  makefile: MakefileSynced & { created: boolean };
  loops: Loop[];
  migration: MigrationPlan | null;
  appToolingMissing: boolean;
  platformFiles: PlatformPlan;
  tsconfig: string[];
  runners: string[];
  eslint: RemovalPlan;
  prettier: RemovalPlan;
  workspace: WorkspaceBuilds;
}

/** What is out of sync, in words (describePlan). */
export interface PlanDescription {
  problems: string[];
  manual: string[];
  notes: string[];
}

/** An app's findings, as syncFindings gives them. */
export interface SyncFindings extends PlanDescription {
  appToolingMissing: boolean;
  packageManager: string;
  predates: string | null;
  linked: FamilyDependency[];
}

/** A tool sync-tooling removes, with the words its findings and its log use. */
interface RemovedDescription {
  key: 'eslint' | 'prettier';
  name: string;
  ignoreFiles: string[];
  configuration: string;
  configKey: string;
  holdsKey: string;
  which: string;
  because: string;
  options: string;
  paths: string;
}

const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;
/**
 * What to do when a pnpm command run with its output on the terminal failed:
 * the cause pnpm 12 gives most often after a sync, ERR_PNPM_IGNORED_BUILDS for
 * a dependency of the app's own (sync-tooling allows the shared ones), and the
 * fix, or else the output to read.
 */
export const pnpmFailed = (command: string): string =>
  `sync-tooling: pnpm ${command} failed. If its output above says ERR_PNPM_IGNORED_BUILDS, a dependency's build script is neither allowed nor denied: add "<name>: true" (or false, to skip it) for each package it names under allowBuilds in ${WORKSPACE}, then run sync-tooling again; otherwise fix what it says, then run sync-tooling again`;
/**
 * The version of the copy of this package installed in the app when it has no
 * sync-tooling (pinned before shared-workflows v0.31.0, the first release that
 * has it), else null: not installed, unreadable, or with sync-tooling.
 */
export function predatesSyncTooling(root: string, io: Pick<ConsumerIo, 'read'>): string | null {
  const text = io.read(path.join(root, 'node_modules', PACKAGE, 'package.json'));
  if (text === null) return null;
  try {
    const pkg = JSON.parse(text) as { bin?: Record<string, string>; version?: string };
    return pkg.bin?.['sync-tooling'] ? null : String(pkg.version);
  } catch {
    return null;
  }
}
/** Why `pnpm exec sync-tooling` is not found in an app whose copy is `version`, and how to move on. */
export const predates = (version: string, ref: string): string =>
  `the installed ${PACKAGE} ${version} predates sync-tooling, so pnpm exec finds no sync-tooling; ${ref} is such a copy: run sync-tooling with --ref and the commit of shared-workflows v0.31.0 or later, the first release that has it`;
/**
 * Why `pnpm exec sync-tooling` is not found when this package follows the
 * workflows to a commit whose copy is `version`: the workflows move first.
 */
const predatesAtWorkflows = (version: string, source: Extract<PinSource, { ref: string }>) =>
  `the installed ${PACKAGE} ${version} predates sync-tooling, so pnpm exec finds no sync-tooling; ${PACKAGE} is pinned at ${source.ref}, the commit the workflows call (${source.pins.map(where).join(', ')}): move those uses: lines to a shared-workflows release that has sync-tooling (v0.31.0 or later), then run sync-tooling again`;
/** pnpm-workspace.yaml with the shared build scripts allowed, written when it lacks one; the names added. */
function allowBuilds(
  root: string,
  io: Pick<ConsumerIo, 'read'>,
  names: string[],
  { write, log }: Pick<Effects, 'write' | 'log'>,
) {
  const workspace = workspaceWithBuilds(io.read(path.join(root, WORKSPACE)), names);
  if (workspace.text === null) return;
  write(path.join(root, WORKSPACE), workspace.text);
  log(
    `${WORKSPACE}: allowed the build scripts of ${workspace.added.join(', ')} (allowBuilds), which pnpm 12 refuses to install without`,
  );
}

/** The options that take a value. */
const VALUED = new Set(['--root', '--native-stack', '--ref', '--from']);

/**
 * The arguments, as `{ root, nativeStack, ref, from, checkOnly, install }`, or
 * `{ error }`. `ref` is null when --ref is not given (the workflows' pin, see
 * pinSource); `from` is the absolute path of the clone, or null. An option's
 * value is never the next option: `--from --check` is a missing value.
 */
export function parseArgs(argv: string[], cwd: string): Args | { error: string } {
  const args: Args = { root: cwd, nativeStack: '', ref: null, from: null, checkOnly: false, install: true };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] as string;
    if (arg === '--check') args.checkOnly = true;
    else if (arg === '--no-install') args.install = false;
    else if (VALUED.has(arg)) {
      const value = argv[++i];
      if (value === undefined || value === '' || value.startsWith('--'))
        return { error: `${arg} takes a value: see sync-tooling --help` };
      if (arg === '--root') args.root = path.resolve(cwd, value);
      else if (arg === '--ref') args.ref = value;
      else if (arg === '--from') args.from = path.resolve(cwd, value);
      else if (['expo', 'bare'].includes(value)) args.nativeStack = value;
      else return { error: `--native-stack takes expo or bare, not ${value}: see sync-tooling --help` };
    } else return { error: `unexpected ${arg}: see sync-tooling --help` };
  }
  if (args.ref !== null && args.from !== null)
    return { error: '--from takes the package from a local clone and --ref from GitHub: give one of them' };
  return args;
}

/** A call to shared-workflows, as `file:line @ref`. */
const where = (pin: CallerPin) => `${pin.file}:${pin.line} @${pin.ref}`;

/**
 * Where to pin this package, as `{ ref, source, pins }`: --ref when given
 * (source '--ref'); else the one ref the app's workflows call shared-workflows
 * at (source 'workflows'), so the package and the workflows are one commit;
 * else v0 (source 'default'). `pins` is every call (lib/pin.mts callerPins, the
 * one-pin row's reader). Workflows that call two or more refs are `{ error }`,
 * naming each call and the fix.
 */
export function pinSource(callers: Caller[], ref: string | null): PinSource {
  const pins = callerPins(callers);
  if (ref !== null) return { ref, source: '--ref', pins };
  const refs = [...new Set(pins.map((pin) => pin.ref))];
  if (refs.length === 0) return { ref: 'v0', source: 'default', pins };
  if (refs.length === 1) return { ref: refs[0] as string, source: 'workflows', pins };
  return {
    error: `sync-tooling: the workflows call shared-workflows at ${refs.length} refs, so there is no one commit to pin ${PACKAGE} at: ${pins.map(where).join(', ')}. Move every one of those uses: lines to the same ref (check-contract's one-pin row asks it too), or give --ref`,
  };
}

/** Why `dir` is no shared-workflows clone that holds this package, or null when it is one. */
export function notAClone(dir: string, io: Pick<ConsumerIo, 'read'>): string | null {
  const file = path.join(dir, PACKAGE_DIR, 'package.json');
  const text = io.read(file);
  if (text === null) return `--from ${dir}: no ${file}: give the root of a shared-workflows clone or worktree`;
  let name: string | null | undefined;
  try {
    name = (JSON.parse(text) as PackageJson).name;
  } catch {
    name = null;
  }
  return name === PACKAGE
    ? null
    : `--from ${dir}: ${file} is not ${PACKAGE} (it names ${name === null ? 'nothing readable' : name}): give the root of a shared-workflows clone or worktree`;
}

/**
 * What sync-tooling would change in an app, as `{ missingScripts,
 * scriptsWithoutSharedCommand, differing, drift, missingExpoPackages,
 * packagesNotInstalled, files, gitignore, mise, hooksNotInstalled, makefile,
 * loops, migration, appToolingMissing, platformFiles, tsconfig, eslint,
 * prettier }`: the scripts to add
 * (name to command), the required scripts with no shared command, the scripts
 * that differ from the shared one, the dev dependencies off their shared
 * version, the SDK-tied packages to add, and the pinned packages node_modules
 * does not hold at their version (why a run after a failed install installs,
 * though package.json is already right); then the starter files the app lacks,
 * the directories its .gitignore misses, .mise.toml as it should be (null when
 * it is), and whether the app's own prepare script leaves the hooks
 * uninstalled; the Makefile as it should be (`{ text, foreign }`, text null
 * when it is), the scripts that loop through sync/app.mk, how to move the app
 * to pnpm (null when it is on pnpm), whether it lacks this package, and the
 * platform versions in its own files (`{ edits, manual }`,
 * lib/sync-platform-files.mts), and each step TypeScript 7 needs in its
 * tsconfig.json (lib/sync-tsconfig.mts), each caller that passes an older
 * hosted macOS image as macos-runner, and the ESLint and the Prettier
 * configuration, packages and scripts to remove or rewrite (lib/sync-eslint.mts,
 * lib/sync-prettier.mts).
 *
 * The CI callers it would create are counted as there already: they decide the
 * profiles, so a fresh app gets what its new callers need in the same run. A
 * caller is created only where the app has no file of that name and calls none
 * of its workflows from a file of its own, and at the ref its callers pin.
 */
export function plan(given: Consumer, contract: Contract, devDependencies: DevDependencies): SyncPlan {
  const ref = existingRef(given.callers);
  const called = callersUse(given.callers);
  const flows = given.io.isNonEmptyDir(path.join(given.root, flowsDirectory(contract)));
  const newCallers = wantedCallers(given.stack.stack, given.deps)
    .map((file): PlannedFile => {
      const text = atRef(starter(file.from), ref);
      return { ...file, text: flows ? text : withoutE2e(text), caller: true };
    })
    .filter(
      (file) =>
        !given.io.exists(path.join(given.root, file.path)) &&
        ![...callersUse([file])].some((workflow) => called.has(workflow)),
    );
  const callers = [
    ...given.callers,
    ...newCallers.map((file) => ({ name: path.basename(file.path), text: file.text })),
  ];
  const consumer: Consumer = { ...given, callers, uses: callersUse(callers), inputs: callerInputs(callers) };
  // There is one: every caller of plan has read a package.json.
  const pkg = consumer.pkg as PackageJson;
  const results = check(contract, consumer);
  const app = { stack: consumer.stack.stack, profiles: activeProfiles(contract, consumer.uses) };
  const missingScripts: Record<string, string> = {};
  const scriptsWithoutSharedCommand: string[] = [];
  for (const { req, level } of results) {
    if (req.kind !== 'package-script' || (level !== 'fail' && level !== 'warn')) continue;
    if (SHARED_SCRIPTS[req.target]) missingScripts[req.target] = SHARED_SCRIPTS[req.target] as string;
    else scriptsWithoutSharedCommand.push(req.target);
  }
  const wanted = wantedDevDependencies(devDependencies, app);
  // The hooks are installed by prepare: added when the app has none, and a
  // note when the app's own does something else.
  const prepare = consumer.scripts.prepare;
  if (prepare === undefined) missingScripts.prepare = PREPARE;
  const miseFile = path.join(consumer.root, '.mise.toml');
  const miseText = consumer.io.read(miseFile);
  const mise = miseSynced(miseText);
  // The gates check() found CI runs, by profile, in contract order, under the
  // names the callers give them.
  const gates: Gates = { checks: [], unit: [] };
  for (const req of contract.requirements) {
    if (req.kind !== 'package-script' || !(req.profile in gates)) continue;
    const { target } = resolved(req, consumer.inputs);
    const profile = gates[req.profile as keyof Gates];
    // check() recorded the scripts CI runs on the consumer.
    if ((consumer as CheckedConsumer).ciScripts.on.has(target) && !profile.includes(target)) profile.push(target);
  }
  const makeText = consumer.io.read(path.join(consumer.root, 'Makefile'));
  const makefile = { ...makefileSynced(makeText, makeBlock(gates)), created: makeText === null };
  // A script that runs a shared target whose recipe runs that script back
  // loops once the Makefile includes sync/app.mk. The shared command replaces
  // it; a script with none (want null) is the app's to fix.
  const loops = (makefile.foreign ? [] : loopingScripts(consumer.scripts)).map((name) => ({
    name,
    have: consumer.scripts[name] as string,
    want: SHARED_SCRIPTS[name] ?? null,
  }));
  const eslint = eslintPlan(pkg, consumer.root, consumer.io);
  // Prettier's scripts are read as ESLint's rewrite leaves them, so a script
  // that runs both loses both, and the two rewrites apply in this order.
  const prettier = prettierPlan(
    { ...pkg, scripts: withScripts(pkg.scripts, eslint.scripts) },
    consumer.root,
    consumer.io,
  );
  // A script that runs ESLint or Prettier is rewritten, not noted as the app's own.
  const rewritten = new Set([...eslint.scripts, ...prettier.scripts].map((script) => script.name));
  const differing = Object.entries(SHARED_SCRIPTS)
    .filter(
      ([name, command]) =>
        consumer.scripts[name] !== undefined &&
        consumer.scripts[name] !== command &&
        !loops.some((loop) => loop.name === name),
    )
    .filter(([name]) => !rewritten.has(name))
    .map(([name, command]) => ({ name, have: consumer.scripts[name] as string, want: command }));
  return {
    missingScripts,
    scriptsWithoutSharedCommand,
    differing,
    drift: devDependencyDrift(pkg, wanted),
    missingExpoPackages: wantedExpoPackages(devDependencies, app).filter((name) => consumer.deps[name] === undefined),
    packagesNotInstalled: wanted
      .filter(({ name, version }) => installedVersion(consumer, name) !== version)
      .map(({ name }) => name),
    files: [
      ...newCallers,
      ...wantedFiles(app, consumer.deps)
        .filter((file) => !consumer.io.exists(path.join(consumer.root, file.path)))
        .map((file): PlannedFile => ({ ...file, text: starter(file.from) })),
    ],
    gitignore: gitignoreMissing(consumer.io.read(path.join(consumer.root, '.gitignore'))),
    mise: mise.text === miseText ? null : mise,
    hooksNotInstalled: prepare !== undefined && !installsHooks(prepare),
    makefile,
    loops,
    migration: migrationPlan(pkg, (name) => consumer.io.exists(path.join(consumer.root, name))),
    appToolingMissing: consumer.deps[PACKAGE] === undefined,
    platformFiles: platformFilesPlan(consumer.stack.stack, consumer.root, consumer.io),
    tsconfig: tsconfigManual(consumer.root, consumer.io),
    runners: staleRunners(results),
    eslint,
    prettier,
    workspace: workspaceWithBuilds(consumer.io.read(path.join(consumer.root, WORKSPACE)), devDependencies.allowBuilds),
  };
}

/**
 * Each call the contract's hosted-runner row fails, with its fix: a caller
 * that passes an older GitHub-hosted macOS image (`macos-26`, or one as the
 * fallback of `${{ vars.X || 'macos-26' }}`). A workflow file is the app's, so
 * this is a step for a human, never an edit.
 */
function staleRunners(results: Finding<Requirement>[]) {
  return results
    .filter(({ req, level }) => req.kind === 'hosted-runner' && level === 'fail')
    .map(({ req, reason }) => `${reason}: ${req.fix.charAt(0).toLowerCase()}${req.fix.slice(1)}`);
}

/** The version of `name` in the app's node_modules, or null. */
function installedVersion(consumer: Consumer, name: string): string | null {
  const text = consumer.io.read(path.join(consumer.root, 'node_modules', name, 'package.json'));
  if (text === null) return null;
  try {
    return (JSON.parse(text) as { version: string }).version;
  } catch {
    return null;
  }
}

const looping = ({ name, have }: Loop) =>
  `the "${name}" script runs "${have}", which sync/app.mk runs back as pnpm ${name}`;

/**
 * The tools sync-tooling removes, in the order it reads and applies them: the
 * plan's key for each, and the words its findings and its log name it with.
 */
const REMOVED: RemovedDescription[] = [
  {
    key: 'eslint',
    name: 'ESLint',
    ignoreFiles: ESLINT_IGNORE_FILES,
    configuration: 'an ESLint configuration',
    configKey: 'eslintConfig',
    holdsKey: 'an eslintConfig',
    which: 'which oxlint and Biome replace',
    because: 'oxlint and Biome replace ESLint',
    options: "carry the app's own rules to oxlint.config.mts or biome.json first",
    paths: "carry the paths it lists to oxlint.config.mts's ignorePatterns or biome.json's files.includes first",
  },
  {
    key: 'prettier',
    name: 'Prettier',
    ignoreFiles: PRETTIER_IGNORE_FILES,
    configuration: 'a Prettier configuration',
    configKey: 'prettier',
    holdsKey: 'a prettier key',
    which: 'which Biome replaces',
    because: 'Biome replaces Prettier',
    options: "carry the app's own formatting options to biome.json first",
    paths: "carry the paths it lists to biome.json's formatter.includes first",
  },
];

/** A script that runs a removed tool, and what sync-tooling does with it, in words. */
function describeRemovedScript(tool: RemovedDescription, { name, have, want }: ScriptChange) {
  const runs = `the "${name}" script runs ${tool.name} ("${have}"), ${tool.which}`;
  if (want === null) return `${runs}: sync-tooling deletes it, as it runs nothing else`;
  if (want === sharedCommand(name)) return `${runs}: sync-tooling sets it to the shared "${want}"`;
  return `${runs}: sync-tooling removes the ${tool.name} command, leaving "${want}"`;
}

/** What sync-tooling removes or rewrites of `tool` (REMOVED), as `--check` problems. */
function describeRemoval(tool: RemovedDescription, removal: RemovalPlan) {
  return [
    ...removal.files.map((file) =>
      tool.ignoreFiles.includes(file)
        ? `${file} is ${tool.name}'s ignore file, which nothing reads once ${tool.name} is gone: sync-tooling deletes it; ${tool.paths}`
        : `${file} is ${tool.configuration}, ${tool.which}: sync-tooling deletes it; ${tool.options}`,
    ),
    ...(removal.configKey
      ? [`package.json holds ${tool.holdsKey}, ${tool.which}: sync-tooling drops it; ${tool.options}`]
      : []),
    ...removal.packages.map(
      ({ name, field }) => `${name} is only for ${tool.name}, ${tool.which}: sync-tooling drops it from ${field}`,
    ),
    ...removal.scripts.map((script) => describeRemovedScript(tool, script)),
  ];
}

/**
 * The missing Expo packages that cannot go through `expo install` yet: after it
 * installs a package, expo install writes the package's config plugin into the
 * app's configuration, and fails on a dynamic one (app.config.ts).
 * withPlatformVersions names expo-build-properties itself, so while the
 * configuration does not apply it yet, that package is added with pnpm add.
 */
function viaPnpm(changes: SyncPlan): string[] {
  return changes.platformFiles.manual.length > 0
    ? changes.missingExpoPackages.filter((name) => name === BUILD_PROPERTIES)
    : [];
}

/**
 * What is out of sync, in words, as `{ problems, manual, notes }`: each
 * problem is a line `--check` fails on; `manual` is the part of them a run
 * cannot fix, the required scripts with no shared command, the looping ones
 * with none, and the platform versions a program cannot write (an Expo
 * configuration, the iOS scene lifecycle), what TypeScript 7 refuses in the
 * app's tsconfig.json (lib/sync-tsconfig.mts) and a caller on an older hosted
 * macOS image; each note is a script the app keeps as its own.
 */
export function describePlan(changes: SyncPlan): PlanDescription {
  const manual = [
    ...changes.scriptsWithoutSharedCommand.map(
      (name) => `"${name}" is required and there is no shared command for it: add it to package.json by hand`,
    ),
    ...changes.loops
      .filter((loop) => loop.want === null)
      .map((loop) => `${looping(loop)}: give it a command of its own`),
    ...changes.platformFiles.manual,
    ...changes.tsconfig,
    ...changes.runners,
    ...(changes.workspace.manual ? [changes.workspace.manual] : []),
  ];
  return {
    manual,
    problems: [
      ...(changes.migration
        ? [
            `the app is on ${changes.migration.manager}${changes.migration.lockfiles.length > 0 ? ` (${changes.migration.lockfiles.join(', ')})` : ''}: sync-tooling moves it to pnpm`,
          ]
        : []),
      ...(changes.appToolingMissing
        ? [
            `${PACKAGE} is not a dependency: sync-tooling adds it at the commit the workflows call shared-workflows at (the commit v0 names when they call none, or the one --ref names)`,
          ]
        : []),
      ...manual,
      ...Object.entries(changes.missingScripts).map(
        ([name, command]) => `the "${name}" script is missing; the shared one is "${command}"`,
      ),
      ...changes.loops
        .filter((loop) => loop.want !== null)
        .map((loop) => `${looping(loop)}; the shared one is "${loop.want}"`),
      ...changes.drift.map(describeDevDependencyDrift),
      ...changes.missingExpoPackages.map((name) =>
        viaPnpm(changes).includes(name)
          ? `${name} is missing: sync-tooling adds it with pnpm add at the version the Expo SDK bundles, because expo install fails on a configuration that does not apply withPlatformVersions yet`
          : `${name} is missing: expo install ${name}`,
      ),
      ...changes.files.map(
        (file) => `${file.path} is missing; the shared starter is ${path.posix.normalize(`sync/files/${file.from}`)}`,
      ),
      ...changes.gitignore.map((dir) => `.gitignore does not ignore ${dir}/`),
      ...(changes.workspace.added.length > 0
        ? [
            `${WORKSPACE} does not allow the build scripts of ${changes.workspace.added.join(', ')} (allowBuilds), so pnpm 12 refuses the install: sync-tooling adds them`,
          ]
        : []),
      ...(changes.mise
        ? [
            '.mise.toml does not hold the shared tools at their pinned versions, between # app-tooling:start and # app-tooling:end',
          ]
        : []),
      ...(changes.makefile.text === null
        ? []
        : [
            changes.makefile.created
              ? 'Makefile is missing; the shared one includes sync/app.mk'
              : 'the Makefile does not hold the gates CI runs for this app, between # app-tooling:start and # app-tooling:end',
          ]),
      ...changes.platformFiles.edits.map(
        (edit) => `${edit.path} is below the platform versions: sync-tooling raises ${edit.change}`,
      ),
      ...REMOVED.flatMap((tool) => describeRemoval(tool, changes[tool.key])),
    ],
    notes: [
      ...changes.differing.map(
        ({ name, have, want }) => `the "${name}" script is the app's own ("${have}"); the shared one is "${want}"`,
      ),
      ...(changes.hooksNotInstalled
        ? [
            `the "prepare" script is the app's own and does not run ${PREPARE}, so the git hooks are not installed: add it`,
          ]
        : []),
      ...(changes.makefile.foreign
        ? [
            `the Makefile is the app's own and does not include the shared targets: put "${MAKE_INCLUDE}" at its top, delete the targets that file defines, and run sync-tooling`,
          ]
        : []),
      ...REMOVED.flatMap((tool) => changes[tool.key].kept).map(
        ({ name, files }) =>
          `${name} stays in package.json: ${files.join(', ')} import${files.length === 1 ? 's' : ''} it`,
      ),
    ],
  };
}

/**
 * The findings for the app at `root`, as `{ problems, manual, notes,
 * appToolingMissing, packageManager, predates, linked }`, or null when there is no package.json
 * there (nothing to sync). `manual` is the part of `problems` a run cannot
 * fix; an unreadable app is one such problem naming why. The last two say how
 * sync-tooling can run there: without this package installed, and under which
 * package manager. The doctor's repository section.
 */
export function syncFindings(
  root: string,
  {
    io = defaultIo,
    contract = readContract(),
    devDependencies = readDevDependencies(),
  }: { io?: ConsumerIo; contract?: Contract; devDependencies?: DevDependencies } = {},
): SyncFindings | null {
  let consumer: Consumer;
  try {
    consumer = readConsumer(root, io);
  } catch (e) {
    const problem = (e as Error).message.replace(/^::error::/, '');
    return {
      problems: [problem],
      manual: [problem],
      notes: [],
      appToolingMissing: false,
      packageManager: 'pnpm',
      predates: null,
      linked: [],
    };
  }
  if (consumer.pkg === null) return null;
  const changes = plan(consumer, contract, devDependencies);
  const { problems, manual, notes } = describePlan(changes);
  return {
    problems,
    manual,
    notes,
    appToolingMissing: changes.appToolingMissing,
    packageManager: changes.migration?.manager ?? 'pnpm',
    predates: predatesSyncTooling(consumer.root, consumer.io),
    linked: linkedDeps(consumer.pkg),
  };
}

/** shared-workflows' tags and branches, as `git ls-remote` lists them; throws when git cannot list them. */
function listShared(exec: Exec) {
  return String(
    exec('git', ['ls-remote', '--tags', '--heads', `https://github.com/${SHARED}.git`], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }),
  );
}

/** What `ref` names in shared-workflows, as `{ commit, version }`, or null; throws when git cannot list it. */
function resolveSharedRef(ref: string, exec: Exec) {
  return refFromRemote(listShared(exec), ref);
}

/**
 * Move an app on npm, yarn or bun to pnpm. Returns false when it is on pnpm
 * already, true once moved, and null when a step failed (said on `error`);
 * package.json is written first, so pnpm accepts the directory, and the old
 * lockfile goes last, so a failed import is retried by the next run.
 */
function migrate(consumer: Consumer, { exec, write, log, error }: Effects): boolean | null {
  const at = (name: string) => path.join(consumer.root, name);
  const pkg = consumer.pkg as PackageJson;
  const migration = migrationPlan(pkg, (name) => consumer.io.exists(at(name)));
  if (migration === null) return false;
  let version: string;
  try {
    version = String(exec('pnpm', ['--version'], { cwd: consumer.root, encoding: 'utf8' })).trim();
  } catch {
    error(
      `sync-tooling: the app is on ${migration.manager} and pnpm does not run: install it (mise install, or corepack enable pnpm when the app has no packageManager that names another manager; sync-tooling already runs pnpm with COREPACK_ENABLE_STRICT=0, so corepack's refusal is not the cause), then run sync-tooling again`,
    );
    return null;
  }
  const hadPnpmLock = consumer.io.exists(at('pnpm-lock.yaml'));
  write(at('package.json'), json(migratedPackage(pkg, migration, version)));
  if (migration.workspaces) write(at('pnpm-workspace.yaml'), workspaceYaml(migration.workspaces));
  if (migration.importLockfile) {
    try {
      exec('pnpm', ['import'], { cwd: consumer.root, stdio: 'inherit' });
    } catch {
      error(
        `sync-tooling: pnpm import failed: see its output above; ${migration.lockfiles.join(', ')} is still there, so run sync-tooling again`,
      );
      return null;
    }
  }
  const removed = hadPnpmLock ? migration.lockfiles : [...migration.lockfiles, 'node_modules'];
  for (const name of removed) rmSync(at(name), { recursive: true, force: true });
  const lock = migration.importLockfile
    ? 'pnpm-lock.yaml imported from it'
    : hadPnpmLock
      ? 'pnpm-lock.yaml kept'
      : 'pnpm-lock.yaml written by the install';
  log(`moved from ${migration.manager} to pnpm ${version}: ${lock}; removed ${removed.join(', ') || 'nothing'}`);
  for (const { name, have, want } of migration.scripts.changed) log(`the "${name}" script: "${have}" -> "${want}"`);
  if (migration.workspaces) log('the workspaces moved into pnpm-workspace.yaml');
  for (const note of migrationNotes(migration)) log(`note: ${note}`);
  return true;
}

/**
 * The commit and release tag to pin this package at, as `{ commit, version }`,
 * having said on `log` which workflow calls --ref leaves at another commit; or
 * the exit code, having said why on `error`. A full SHA the workflows call is
 * taken as it is, with its `# vX.Y.Z`, and asks git nothing.
 */
function pinTarget(
  source: Extract<PinSource, { ref: string }>,
  { exec, log, error }: Effects,
): { commit: string; version: string | null } | number {
  if (source.source === 'workflows' && isCommit(source.ref)) {
    const comment = (source.pins[0] as CallerPin).comment;
    return { commit: source.ref, version: /^v\d+\.\d+\.\d+$/.test(comment) ? comment : null };
  }
  let listing: string;
  try {
    listing = listShared(exec);
  } catch (e) {
    error(
      `sync-tooling: git ls-remote failed, so ${PACKAGE} cannot be added at ${source.ref}: ${String((e as Error).message).split('\n')[0]}`,
    );
    return 1;
  }
  const found = refFromRemote(listing, source.ref);
  if (found === null) {
    const called =
      source.source === 'workflows'
        ? `, which the workflows call (${source.pins.map(where).join(', ')}): move them to a tag or commit that is there, or give --ref`
        : '';
    error(`sync-tooling: ${source.ref} is no tag, branch or commit of ${SHARED}${called}`);
    return 1;
  }
  if (source.source === '--ref') {
    const elsewhere = source.pins.filter(
      (pin) => (isCommit(pin.ref) ? pin.ref : refFromRemote(listing, pin.ref)?.commit) !== found.commit,
    );
    if (elsewhere.length > 0) {
      const at = found.version ? `${found.commit} # ${found.version}` : found.commit;
      log(
        `note: --ref ${source.ref} is ${found.commit}, but the workflows call another commit (${elsewhere.map(where).join(', ')}): move those uses: lines to @${at} too, so the workflows and ${PACKAGE} are one commit (check-contract's one-pin row)`,
      );
    }
  }
  return found;
}

/**
 * Add this package to an app that lacks it, or re-pin it, at the commit
 * pinSource names (or link it to --from), then install and go on in the
 * installed copy. Returns the exit code, or null when this run goes on itself:
 * with --no-install, and when only --ref brought it here and the package is at
 * that commit already.
 */
function bootstrap(consumer: Consumer, args: Args, { refOnly }: { refOnly: boolean }, effects: Effects): number | null {
  const { exec, write, log, error, io, devDependencies } = effects;
  const manifest = consumer.pkg as PackageJson;
  const have = consumer.deps[PACKAGE] ?? null;
  const field: DependencyField = manifest.dependencies?.[PACKAGE] === undefined ? 'devDependencies' : 'dependencies';
  let want: string;
  let said: string;
  let source: PinSource | null = null;
  if (args.from === null) {
    source = pinSource(consumer.callers, args.ref);
    if (source.error !== undefined) {
      error(source.error);
      return 2;
    }
    const found = pinTarget(source, effects);
    if (typeof found === 'number') return found;
    want = specFor(found.commit, PACKAGE_DIR);
    if (refOnly && want === have) {
      log(`${PACKAGE} is at ${found.commit} already, the commit --ref ${args.ref} names`);
      return null;
    }
    said = `${have === null ? 'added' : 'pinned'} ${PACKAGE} at ${found.commit}${found.version ? ` (${found.version})` : ''}`;
    if (linkedDeps(consumer.pkg).some((dep) => dep.name === PACKAGE)) said += `, replacing its link (${have})`;
  } else {
    want = linkSpec(path.join(args.from, PACKAGE_DIR));
    said = `${have === null ? 'added' : 'linked'} ${PACKAGE} as ${want}, no request to GitHub; doctor and check-contract fail on a link, so run sync-tooling without --from before this is merged`;
  }
  const pkg = applyDevDependencies(manifest, [{ name: PACKAGE, have, want, field }]);
  write(path.join(consumer.root, 'package.json'), json(pkg));
  log(said);
  if (!args.install) return null;
  allowBuilds(consumer.root, io, devDependencies.allowBuilds, { write, log });
  const handOff = [
    'exec',
    'sync-tooling',
    '--root',
    consumer.root,
    ...(args.nativeStack ? ['--native-stack', args.nativeStack] : []),
    ...(args.from === null ? [] : ['--from', args.from]),
  ];
  for (const command of [['install'], handOff]) {
    const old = command === handOff ? predatesSyncTooling(consumer.root, io) : null;
    if (old !== null) {
      const why =
        source === null
          ? `the clone at ${args.from} holds ${PACKAGE} ${old}, which predates sync-tooling, so pnpm exec finds no sync-tooling: check out a shared-workflows commit that has it there, then run sync-tooling again`
          : source.source === 'workflows'
            ? predatesAtWorkflows(old, source)
            : predates(old, source.ref);
      error(`sync-tooling: ${why}`);
      return 1;
    }
    try {
      exec('pnpm', command, { cwd: consumer.root, stdio: 'inherit' });
    } catch {
      error(
        command[0] === 'install'
          ? pnpmFailed('install')
          : `sync-tooling: pnpm ${command.slice(0, 2).join(' ')} failed: see its output above, then run sync-tooling again`,
      );
      return 1;
    }
  }
  return 0;
}

/**
 * The ref the CI callers sync-tooling creates should call when the app has
 * none: this package's commit with its release tag, or null when the package
 * is not pinned to a commit or no release tag is on it. They then keep the
 * starters' pin, `starterRef` (a release commit with its `# vX.Y.Z`, the
 * guide's), which the contract accepts.
 */
function packageRef(consumer: Consumer, starterRef: string | null, { exec, log }: Effects): string | null {
  const commit = sharedDeps(consumer.pkg).find((dep) => dep.name === PACKAGE)?.commit ?? null;
  if (commit === null || !isCommit(commit)) return null;
  try {
    // A full SHA always resolves to itself.
    const { version } = resolveSharedRef(commit, exec) as { version: string | null };
    if (version !== null) return `${commit} # ${version}`;
    log(
      `note: no release tag is at ${commit}, so the new CI callers keep the starters' pin, ${starterRef}; pin them to a release with its # vX.Y.Z`,
    );
  } catch {
    log(
      `note: git ls-remote failed, so the new CI callers keep the starters' pin, ${starterRef}; pin them to ${commit} with its # vX.Y.Z`,
    );
  }
  return null;
}

/**
 * Add `name` with pnpm at the version the app's Expo SDK bundles
 * (node_modules/expo/bundledNativeModules.json), without Expo touching the
 * app's configuration. True when it is added; false having said why, in one
 * line naming the package and the fix when pnpm's trust policy refused a
 * release as a downgrade.
 */
function addBundled(consumer: Consumer, name: string, { exec, log, error }: Effects): boolean {
  const versions = JSON.parse(
    consumer.io.read(path.join(consumer.root, 'node_modules', 'expo', 'bundledNativeModules.json')) ?? '{}',
  ) as Record<string, string>;
  const bundled = versions[name] ?? null;
  if (bundled === null) {
    error(
      `sync-tooling: node_modules/expo/bundledNativeModules.json names no version of ${name}: check that pnpm install put expo there, then run sync-tooling again`,
    );
    return false;
  }
  const spec = `${name}@${bundled}`;
  let output: string | undefined;
  try {
    // Captured, so a trust refusal can be named; passed through either way.
    output = exec('pnpm', ['add', spec], {
      cwd: consumer.root,
      encoding: 'utf8',
      stdio: ['inherit', 'pipe', 'pipe'],
    }) as string | undefined;
  } catch (e) {
    const { stdout, stderr } = e as { stdout?: string; stderr?: string };
    const said = [stdout, stderr].join('').trimEnd();
    if (said !== '') error(said);
    const refused = /trust\s+downgrade\s+for\s+"([^"]+)"/i.exec(said)?.[1];
    error(
      refused === undefined
        ? `sync-tooling: pnpm add ${spec} failed: see its output above, then run sync-tooling again`
        : `sync-tooling: pnpm refused ${refused} as a trust downgrade: when the release is sound, add a reasoned '${refused}' entry to trustPolicyExclude in pnpm-workspace.yaml (see "Trust exclusions" in the consumer guide), then run sync-tooling again`,
    );
    return false;
  }
  if (output) log(output.trimEnd());
  log(
    `${name} added at ${bundled}, the version the Expo SDK bundles, with pnpm add: expo install would write it into a configuration that does not apply withPlatformVersions yet`,
  );
  return true;
}

/** Command-line entry; returns the exit code. */
export function main(
  argv = process.argv.slice(2),
  {
    cwd = process.cwd(),
    log = console.log,
    error = console.error,
    io = defaultIo,
    write = writeFileSync,
    exec: spawn = execFileSync,
    contract = readContract(),
    devDependencies = readDevDependencies(),
    interfaces = readInterfaces(),
  }: MainEffects = {},
): number {
  if (answerHelp(argv, import.meta.url, log)) return 0;
  // Corepack refuses every pnpm command in an app whose packageManager names
  // another manager (npm, yarn, bun) unless strict mode is off; every pnpm
  // process runs with it off. Harmless without corepack.
  const exec: Exec = (command, commandArgs, options) =>
    spawn(command, commandArgs, { ...options, env: { ...process.env, ...options.env, COREPACK_ENABLE_STRICT: '0' } });
  const args = parseArgs(argv, cwd);
  if (args.error !== undefined) {
    error(args.error);
    return 2;
  }
  const notClone = args.from === null ? null : notAClone(args.from, io);
  if (notClone !== null) {
    error(`sync-tooling: ${notClone}`);
    return 2;
  }
  let consumer: Consumer;
  try {
    consumer = readConsumer(args.root, io, { nativeStack: args.nativeStack });
  } catch (e) {
    error((e as Error).message.replace(/^::error::/, ''));
    return 1;
  }
  if (consumer.pkg === null) {
    error(
      `no package.json in ${consumer.root}: sync-tooling sets up an app that exists. Start a new one from the template (gh repo create <owner>/<app> --template blinkbitcoin/react-native-mobile-template --private --clone) or with pnpm create expo-app <app>, then run sync-tooling in it`,
    );
    return 1;
  }
  const effects: Effects = { exec, write, log, error, io, devDependencies };
  const reread = () => readConsumer(args.root, io, { nativeStack: args.nativeStack });
  if (!args.checkOnly) {
    const moved = migrate(consumer, effects);
    if (moved === null) return 1;
    if (moved) consumer = reread();
    // --from re-pins to its link unless the app has that link already; without
    // it, a link left by an earlier --from is replaced with the GitHub pin.
    // --ref re-pins an app that has the package; a run without it leaves the pin.
    const linked = linkedDeps(consumer.pkg).some((dep) => dep.name === PACKAGE);
    const repin = args.from === null ? linked : consumer.deps[PACKAGE] !== linkSpec(path.join(args.from, PACKAGE_DIR));
    const needed = consumer.deps[PACKAGE] === undefined || predatesSyncTooling(consumer.root, io) !== null || repin;
    if (needed || args.ref !== null) {
      const code = bootstrap(consumer, args, { refOnly: !needed }, effects);
      if (code !== null) return code;
      consumer = reread();
    }
  }
  const changes = plan(consumer, contract, devDependencies);
  const { problems, manual, notes } = describePlan(changes);
  const { stack, reason } = consumer.stack;
  log(`${stack} app (${reason})`);
  for (const note of notes) log(`note: ${note}`);

  const added = Object.keys(changes.missingScripts);
  const unlooped = changes.loops.filter((loop) => loop.want !== null);
  if (args.checkOnly) {
    for (const problem of problems) error(problem);
    if (problems.length > 0) {
      error(`sync-tooling: ${problems.length} difference(s); run sync-tooling to apply them`);
      return 1;
    }
    log('sync-tooling: in sync');
    return 0;
  }

  const removesFromPackage = REMOVED.some(
    ({ key }) => changes[key].packages.length > 0 || changes[key].scripts.length > 0 || changes[key].configKey,
  );
  const changed = added.length > 0 || unlooped.length > 0 || changes.drift.length > 0 || removesFromPackage;
  if (changed) {
    const pkg = withoutPrettier(
      withoutEslint(applyDevDependencies(consumer.pkg as PackageJson, changes.drift), changes.eslint),
      changes.prettier,
    );
    const scripts = {
      ...consumer.scripts,
      ...changes.missingScripts,
      ...Object.fromEntries(unlooped.map((loop) => [loop.name, loop.want as string])),
    };
    // In REMOVED's order: Prettier's rewrite reads what ESLint's leaves (plan).
    pkg.scripts = withScripts(withScripts(scripts, changes.eslint.scripts), changes.prettier.scripts);
    write(path.join(consumer.root, 'package.json'), `${JSON.stringify(pkg, null, 2)}\n`);
    for (const name of added) log(`added the "${name}" script`);
    for (const loop of unlooped)
      log(`set the "${loop.name}" script to the shared "${loop.want}": "${loop.have}" looped through sync/app.mk`);
    for (const entry of changes.drift)
      log(`${entry.name} ${entry.have === null ? 'added at' : `${entry.have} ->`} ${entry.want}`);
    for (const tool of REMOVED) {
      const removal = changes[tool.key];
      if (removal.configKey) log(`dropped the ${tool.configKey} key from package.json: ${tool.because}`);
      for (const { name, field } of removal.packages) log(`dropped ${name} from ${field}: ${tool.because}`);
      for (const { name, have, want } of removal.scripts) {
        log(
          want === null
            ? `deleted the "${name}" script ("${have}"): it ran only ${tool.name}`
            : `the "${name}" script: "${have}" -> "${want}": ${tool.because}`,
        );
      }
    }
  }
  for (const tool of REMOVED) {
    for (const file of changes[tool.key].files) {
      rmSync(path.join(consumer.root, file), { force: true });
      log(`deleted ${file}: ${tool.because}`);
    }
  }
  // The files need no install: a starter is written only where there is none,
  // and the two kept-current files only where they differ.
  const starters = changes.files.filter((file) => file.caller);
  const callerRef =
    starters.length > 0 && existingRef(consumer.callers) === null
      ? packageRef(consumer, existingRef(starters), effects)
      : null;
  for (const file of changes.files) {
    mkdirSync(path.dirname(path.join(consumer.root, file.path)), { recursive: true });
    write(
      path.join(consumer.root, file.path),
      file.caller && callerRef !== null ? atRef(file.text, callerRef) : file.text,
    );
    log(`created ${file.path}`);
  }
  if (changes.gitignore.length > 0) {
    const file = path.join(consumer.root, '.gitignore');
    write(file, gitignoreWith(consumer.io.read(file), changes.gitignore));
    log(`.gitignore: added ${changes.gitignore.map((dir) => `/${dir}/`).join(', ')}`);
  }
  if (changes.mise) {
    write(path.join(consumer.root, '.mise.toml'), changes.mise.text);
    log('.mise.toml: the shared tools written between # app-tooling:start and # app-tooling:end');
    if (changes.mise.moved.length > 0)
      log(`.mise.toml: ${changes.mise.moved.join(', ')} moved into that block from the app's own lines`);
  }
  if (changes.makefile.text !== null) {
    write(path.join(consumer.root, 'Makefile'), changes.makefile.text);
    log(
      changes.makefile.created
        ? 'created Makefile'
        : 'Makefile: the gates CI runs written between # app-tooling:start and # app-tooling:end',
    );
  }
  for (const edit of changes.platformFiles.edits) {
    write(path.join(consumer.root, edit.path), edit.text);
    log(`${edit.path}: raised ${edit.change}`);
  }
  if (changes.workspace.text !== null) allowBuilds(consumer.root, consumer.io, devDependencies.allowBuilds, effects);
  const wrote =
    REMOVED.some(({ key }) => changes[key].files.length > 0) ||
    changes.files.length > 0 ||
    changes.gitignore.length > 0 ||
    changes.mise !== null ||
    changes.makefile.text !== null ||
    changes.platformFiles.edits.length > 0 ||
    changes.workspace.text !== null;
  if (args.install) {
    // That package is added with pnpm add instead (viaPnpm), and the run ends on
    // the manual step, not Expo's error.
    const pnpmAdded = viaPnpm(changes);
    const expoInstall = changes.missingExpoPackages.filter((name) => !pnpmAdded.includes(name));
    const commands = [];
    if (changed || changes.missingExpoPackages.length > 0 || changes.packagesNotInstalled.length > 0)
      commands.push(['install']);
    if (expoInstall.length > 0) commands.push(['exec', 'expo', 'install', ...expoInstall]);
    for (const command of commands) {
      try {
        exec('pnpm', command, { cwd: consumer.root, stdio: 'inherit' });
      } catch {
        // Its own output said why; package.json is already written, so the
        // next run picks up from here.
        error(
          command[0] === 'install'
            ? pnpmFailed('install')
            : `sync-tooling: pnpm ${command.join(' ')} failed: see its output above, then run sync-tooling again`,
        );
        return 1;
      }
    }
    for (const name of pnpmAdded) {
      if (!addBundled(consumer, name, effects)) return 1;
    }
  }
  const acted =
    changed ||
    wrote ||
    changes.missingExpoPackages.length > 0 ||
    (args.install && changes.packagesNotInstalled.length > 0);
  const after = reread();
  const steps = nextSteps({
    consumer: after,
    results: check(contract, after),
    contract,
    interfaces,
    wroteMise: changes.mise !== null,
  });
  // What the run could not do itself comes right after mise install: the Expo
  // packages a --no-install run leaves, then the edits sync-tooling cannot make.
  const own = [...manual];
  // A package expo install cannot take yet is not told to run it: sync-tooling
  // adds it with pnpm add once pnpm install has put expo in node_modules.
  const pending = changes.missingExpoPackages.filter((name) => !viaPnpm(changes).includes(name));
  if (!args.install && pending.length > 0)
    own.unshift(`pnpm install, then pnpm exec expo install ${pending.join(' ')}`);
  if (!args.install && viaPnpm(changes).length > 0) {
    own.push(
      `${pending.length > 0 ? '' : 'pnpm install, then '}run sync-tooling again: it adds ${viaPnpm(changes).join(' ')} with pnpm add at the version the Expo SDK bundles (expo install fails on a configuration that does not apply withPlatformVersions yet)`,
    );
  }
  steps.splice(changes.mise !== null ? 1 : 0, 0, ...own);
  log('next steps:');
  steps.forEach((step, i) => {
    log(`  ${i + 1}. ${step}`);
  });
  // Exit 0 once the sync is applied: the steps left are a human's, not a failure.
  // There are always two or more (the callers' variables, and the confirm step).
  log(acted ? `sync-tooling: done: ${steps.length} steps left` : 'sync-tooling: in sync');
  return 0;
}

if (isProgram(import.meta.url, process.argv[1])) process.exitCode = main();
