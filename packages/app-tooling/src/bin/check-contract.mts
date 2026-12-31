#!/usr/bin/env node
// Answer "is this repository wired up for the shared workflows?" in one report,
// before a run spends twenty minutes answering it one red job at a time.
//
//   check-contract [--root DIR] [--profile checks,unit,...] [--native-stack expo|bare]
//                  [--json] [--skeleton]
//
// Why this exists. Every gate in this family already fails with a good message:
// `run-script.sh` names the script it wanted, `tool-version.sh` names the file.
// What none of them can do is tell you the *other* eight things that are also
// missing, because each one runs in its own job and dies on the first. A repo
// that was never generated from react-native-mobile-template therefore learns
// the contract serially - nine parallel reds, then the next seam one push later.
//
// So this reads the contract as data (../contract.json), checks the whole of it
// against a consumer checkout, and reports everything at once with a fix per
// finding. It runs before the setup action, so it may use nothing but node: no
// pnpm, no yq, no installed dependencies, no node_modules. (It does ask git
// which directories it tracks, to tell an Expo app from a bare React Native
// one; git is on every runner image, and a checkout without it reads as
// tracking nothing.)
//
// It is deliberately conservative about what counts as a failure. A gate the
// caller turned off is not a finding. A gate shared-workflows has a fallback for
// is a warning, not a failure - the run will go green, just not measuring what
// the consumer would have measured. Only a requested gate that cannot run at all
// is a failure. A repository is allowed to use part of this family.
import { appendFileSync, existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { dependencyAgeExceptions, readSection } from '../lib/config.mts';
import { validateEnvJson } from '../lib/env-validate.mts';
import { expandIncludes } from '../lib/makefile.mts';
import { isTracked, type NativeStack, resolveNativeStack, type Stack } from '../lib/native-stack.mts';
import { pinProblems } from '../lib/pin.mts';
import type { IosPlatform } from '../lib/platforms.mts';
import { runtimePrereleases } from '../lib/runtime-prereleases.mts';
import {
  describeDevDependencyDrift,
  devDependencyDrift,
  readDevDependencies,
  wantedDevDependencies,
} from '../lib/sync-dependencies.mts';
import { answerHelp } from '../lib/usage.mts';

const HERE = path.dirname(fileURLToPath(import.meta.url));

// ---------------------------------------------------------------------------
// The shapes
// ---------------------------------------------------------------------------

/** Every profile there is (contract.schema.json's `profileName`). */
export type ProfileName =
  'checks' | 'unit' | 'e2e' | 'stories' | 'web' | 'badges' | 'code-scanning' | 'security' | 'release';

/** One profile of contract.json: the reusable workflows that switch it on, and how it applies. */
export interface ContractProfile {
  workflows: string[];
  withoutCaller?: true;
  makeCi?: true;
  title?: string;
}

/** What every requirement has, whatever its kind. */
interface RequirementFields {
  id: string;
  label?: string;
  profile: ProfileName;
  stack?: Stack;
  workflow?: string[];
  neededBy: string;
  /** The workflow input that switches the row, as `workflow.yml:input`, or null for one that is always on. */
  toggle: string | null;
  toggleValue?: 'script-name';
  defaultOn: boolean;
  severity: 'required' | 'degrades' | 'optional';
  fix: string;
  guide: string;
}

/** What each kind checks for, and the fields only that kind has. */
interface KindFields {
  'package-script': { target: string };
  'package-dep': { target: string };
  'dev-dependency-pins': { target: string };
  file: { target: string[] };
  'dir-nonempty': { target: string };
  'pinned-tool': { target: string[] };
  'ignores-workflows': { target: string };
  'ignores-workflows-or-narrow': { target: string };
  'caller-path': { target: string[] };
  'hosted-runner': { target: string };
  'caller-permissions': { target: null };
  'no-copy': { target: string[] };
  'one-pin': { target: null };
  'tracked-dir': { target: string };
  'file-mentions': { target: string[]; files: string[] };
  lane: { target: string[] };
  'runtime-prereleases': { target: string };
  'make-ci-reaches-ci': { target: string };
  'ci-runs-make-ci': { target: string };
  'lane-environment': { target: string[]; prefix: string };
}

/** How a requirement is checked: one entry of `CHECKERS` per kind. */
export type RequirementKind = keyof KindFields;

/** A requirement of one kind, or of any of a union of kinds. */
export type RequirementOf<Kind extends RequirementKind> = {
  [K in Kind]: RequirementFields & { kind: K } & KindFields[K];
}[Kind];

/** One requirement of contract.json, told apart by its `kind`. */
export type Requirement = RequirementOf<RequirementKind>;

/** contract.json, as contract.schema.json describes it. */
export interface Contract {
  '$schema-notes'?: Record<string, string>;
  profiles: Record<ProfileName, ContractProfile>;
  requirements: Requirement[];
}

/** The filesystem and git, as the checks reach a consumer. */
export interface ConsumerIo {
  /** The text of a file, or null when it cannot be read. */
  read(file: string): string | null;
  exists(file: string): boolean;
  isNonEmptyDir(dir: string): boolean;
  /** The names in a directory, none when it cannot be read. */
  list(dir: string): string[];
  /** Whether git tracks anything under `dir`. */
  tracked(root: string, dir: string): boolean;
  /** Adds to a file: the job summary, when the run has one. */
  append?(file: string, text: string): void;
}

/** What is read of a consumer's package.json; every other field is there, unread. */
export interface PackageJson {
  name?: string;
  packageManager?: string;
  scripts?: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  [field: string]: unknown;
}

/** One of the consumer's own workflow files. */
export interface Caller {
  name: string;
  text: string;
}

/** A workflow of the consumer's by its text alone: which file it is does not matter. */
export type CallerText = Pick<Caller, 'text'> & Partial<Caller>;

/** The inputs the callers pass, keyed `<workflow>.yml:<input>`. */
export type CallerInputs = Map<string, string>;

/** The mise config a consumer has, or a null `file`, and the tools it pins. */
export interface MiseTools {
  file: string | null;
  tools: Set<string>;
}

/** The scripts CI runs: `on` surely, `maybe` also those behind a toggle only the run can read. */
export interface CiScripts {
  on: Set<string>;
  maybe: Set<string>;
}

/** Everything the checks need from a consumer checkout, as `readConsumer` returns it. */
export interface Consumer {
  fastlaneDirectory: string;
  repository: string;
  workingDirectory: string;
  root: string;
  io: ConsumerIo;
  pkg: PackageJson | null;
  scripts: Record<string, string>;
  deps: Record<string, string>;
  miseTools: MiseTools;
  callers: Caller[];
  uses: Set<string>;
  inputs: CallerInputs;
  stack: NativeStack;
  now: number;
  /** The active profiles and the scripts CI runs: `check` records both (`CheckedConsumer`). */
  profiles?: Set<string>;
  ciScripts?: CiScripts;
  /** Read from this package unless given. */
  iosPlatform?: Pick<IosPlatform, 'runner' | 'xcode'>;
  callerPermissions?: CallerPermissions;
  callerPermissionsFile?: string;
}

/** A consumer `check` has run on: it now holds the active profiles and the scripts CI runs. */
export type CheckedConsumer = Consumer & Required<Pick<Consumer, 'profiles' | 'ciScripts'>>;

/** The interface one reusable workflow declares. */
export interface WorkflowInterface {
  inputs: Record<string, { type: string; required: boolean }>;
  secrets: Record<string, { required: boolean }>;
  outputs: string[];
}

/** interfaces.json: every reusable workflow's interface, by its file name. */
export interface Interfaces {
  workflows: Record<string, WorkflowInterface>;
}

/** A `permissions:` value that could be read: a level for every scope, or a level each. */
export interface ReadableGrant {
  all: string | null;
  scopes: Map<string, string>;
  unreadable?: undefined;
}

/** A `permissions:` value, or the text of one written in a form that is not read. */
export type Grant = ReadableGrant | { unreadable: string };

/** One job of a consumer's workflow that calls a reusable workflow (`callerCalls`). */
export interface CallerCall {
  file: string;
  job: string;
  workflow: string;
  /** Each input the job passes, by its raw YAML value. */
  with: Map<string, string>;
  /** The text of each input written as a block scalar. */
  blocks: Map<string, string>;
  /** The secrets the job passes, or null for `secrets: inherit`. */
  secrets: Set<string> | null;
  permissions: Grant | null;
  workflowPermissions: Grant | null;
  /** The outputs of this job the rest of its file reads. */
  reads: Set<string>;
  /** Whether its `with:` or `secrets:` is written in a form that is not read. */
  unreadable: boolean;
}

/** What a workflow needs granted only when the caller passes one input. */
export interface ConditionalNeed {
  input: string;
  is: 'true' | 'set';
  default: string | number | boolean | null;
  grants: Record<string, string>;
  why: string;
}

/** What one reusable workflow needs the job that calls it to grant. */
export interface WorkflowNeeds {
  always?: Record<string, string>;
  when?: ConditionalNeed[];
}

/** caller-permissions.json: each reusable workflow's needs, by its file name. */
export interface CallerPermissions {
  workflows: Record<string, WorkflowNeeds>;
}

/** What one requirement's check found. */
export type CheckResult =
  | { status: 'ok'; detail?: string | undefined; reason?: undefined }
  | { status: 'missing' | 'skip'; reason: string; detail?: undefined };

/** The call rule, shaped like a requirement but held to no profile, toggle or target. */
export interface CallRule {
  id: string;
  kind: 'call-interface';
  label: string;
  neededBy: string;
  fix: string;
  guide: string;
  severity: 'required';
  target?: undefined;
  toggle?: undefined;
  toggleValue?: undefined;
  defaultOn?: undefined;
}

interface OkFinding<Rule> {
  req: Rule;
  level: 'ok';
  detail?: string | undefined;
  reason?: undefined;
}

interface ReasonedFinding<Rule, Level> {
  req: Rule;
  level: Level;
  reason: string;
  detail?: undefined;
}

/** One line of the report: a requirement or the call rule, how it stands, and why. */
export type Finding<Rule = Requirement | CallRule> =
  OkFinding<Rule> | ReasonedFinding<Rule, 'skip'> | ReasonedFinding<Rule, 'warn'> | ReasonedFinding<Rule, 'fail'>;

/**
 * The contract, as `{ profiles, requirements }`, refused when a requirement is
 * of a kind this version has no check for (`validateContract`).
 */
export function readContract(file = path.join(HERE, '..', '..', 'contract.json')): Contract {
  return validateContract(JSON.parse(readFileSync(file, 'utf8')) as Contract);
}

// ---------------------------------------------------------------------------
// Reading the consumer
// ---------------------------------------------------------------------------

/**
 * Everything the checks need from a consumer checkout, read once. Injected as a
 * whole in the tests, so no case needs a temp directory unless it wants one.
 */
export function readConsumer(
  repository: string,
  io: ConsumerIo = defaultIo,
  { nativeStack = '' }: { nativeStack?: string } = {},
): Consumer {
  // The callers are the repository's own: GitHub reads .github/workflows/ at
  // the root whatever directory the app lives in. Everything else is the app's,
  // read under the working-directory the callers pass.
  const callers = readCallers(repository, io);
  const inputs = callerInputs(callers);
  const workingDirectory = workingDirectoryInput(inputs);
  const root = workingDirectory ? path.join(repository, workingDirectory) : repository;
  const pkgText = io.read(path.join(root, 'package.json'));
  let pkg: PackageJson | null = null;
  if (pkgText !== null) {
    try {
      pkg = JSON.parse(pkgText) as PackageJson | null;
    } catch (error) {
      // A package.json that does not parse is worth saying out loud rather than
      // reporting as "no scripts": every script finding below would be a lie.
      throw new Error(`::error::${path.join(root, 'package.json')} is not valid JSON: ${(error as Error).message}`, {
        cause: error,
      });
    }
  }
  const deps = { ...pkg?.dependencies, ...pkg?.devDependencies };
  const input = nativeStack.trim() || stackInput(inputs);
  return {
    // Where the Fastfile, the lanes and the store metadata live: the callers'
    // fastlane-directory, else fastlane.
    fastlaneDirectory: fastlaneInput(inputs),
    // The repository checked out, and the app's directory inside it: the
    // callers' working-directory, '' when they pass none. `root` is where every
    // check below reads.
    repository,
    workingDirectory,
    root,
    io,
    pkg,
    scripts: pkg?.scripts ?? {},
    deps,
    miseTools: readMiseTools(root, io),
    callers,
    uses: callersUse(callers),
    inputs,
    // The rule every consumer of lib/native-stack.mts applies; git is asked
    // only when no input decides.
    stack: resolveNativeStack({ input, dependencies: deps, iosTracked: input === '' && io.tracked(root, 'ios') }),
    // The day an exception's `until` is read against.
    now: Date.now(),
  };
}

/**
 * The literal value the callers pass for one input, or '' when none passes a
 * literal one. An expression is decided at run time and cannot be read here,
 * so it is left out. Two different literals are an error naming each value
 * and the workflows that pass it, then `why`.
 */
export function literalInput(inputs: CallerInputs, input: string, why: string): string {
  const values = new Map<string, string[]>();
  for (const [key, value] of inputs) {
    const [workflow, name] = key.split(':') as [string, string];
    if (name !== input || value === '' || value.includes('${{')) continue;
    values.set(value, [...(values.get(value) ?? []), workflow]);
  }
  if (values.size > 1) {
    const each = [...values].map(([value, workflows]) => `${value} (${workflows.join(', ')})`).join(', ');
    throw new Error(`::error::the callers pass different ${input} inputs: ${each}. ${why}`);
  }
  return values.size === 1 ? ([...values.keys()][0] as string) : '';
}

/**
 * The native-stack input the callers pass, or '' when none passes a literal
 * one, which leaves the stack to the rule. Two different literals are an
 * error: a repository is one stack, and a caller that says otherwise to one
 * workflow would build what the others do not check.
 */
export function stackInput(inputs: CallerInputs): string {
  return literalInput(
    inputs,
    'native-stack',
    'A repository is one stack: pass the same value to every workflow that takes it',
  );
}

/**
 * The directory holding the Fastfile, the lanes and the store metadata: the
 * fastlane-directory the callers pass (relative to the working directory, its
 * trailing slashes dropped), else `fastlane`, the workflows' default. Two
 * different literals are an error: the lanes the build runs and the ones
 * publish-store.yml runs would be two different Fastfiles.
 */
export function fastlaneInput(inputs: CallerInputs): string {
  const value = literalInput(
    trimSlashes(inputs, 'fastlane-directory'),
    'fastlane-directory',
    'A repository has one Fastfile: pass the same fastlane-directory to every workflow that takes it',
  );
  return value || 'fastlane';
}

/**
 * The directory the app lives in, relative to the repository root: the
 * working-directory the callers pass (its trailing slashes dropped), else ''
 * for the root itself, the workflows' default. Two different literals are an
 * error: the gates one workflow runs and the build another makes would be two
 * different apps.
 */
export function workingDirectoryInput(inputs: CallerInputs): string {
  return literalInput(
    trimSlashes(inputs, 'working-directory'),
    'working-directory',
    'A repository has one app directory: pass the same working-directory to every workflow that takes it',
  );
}

/** The inputs, with one input's trailing slashes dropped wherever it is passed. */
function trimSlashes(inputs: CallerInputs, input: string): CallerInputs {
  return new Map(
    [...inputs].map(([key, value]) => [key, key.endsWith(`:${input}`) ? value.replace(/\/+$/, '') : value]),
  );
}

/**
 * The real filesystem, as the checks reach it. Exported so the tests can hold
 * each method to its contract against a temporary directory.
 */
export const defaultIo = {
  read(file: string) {
    try {
      return readFileSync(file, 'utf8');
    } catch {
      return null;
    }
  },
  exists(file: string) {
    return existsSync(file);
  },
  isNonEmptyDir(dir: string) {
    try {
      return statSync(dir).isDirectory() && readdirSync(dir).length > 0;
    } catch {
      return false;
    }
  },
  list(dir: string) {
    try {
      return readdirSync(dir);
    } catch {
      return [];
    }
  },
  tracked(root: string, dir: string) {
    return isTracked(root, dir);
  },
  // Synchronous on purpose. This used to be a dynamic import() in the CLI
  // branch, and `process.exit()` two lines later killed the pending promise -
  // the job summary was written on a passing run and lost on exactly the
  // failing runs it exists for.
  append(file: string, text: string) {
    appendFileSync(file, text);
  },
} satisfies ConsumerIo;

/** Tool names in a mise config's `[tools]` table. Empty set when there is none. */
export function readMiseTools(root: string, io: ConsumerIo = defaultIo): MiseTools {
  for (const name of ['.mise.toml', 'mise.toml', '.config/mise/config.toml']) {
    const text = io.read(path.join(root, name));
    if (text === null) continue;
    return { file: name, tools: parseMiseTools(text) };
  }
  return { file: null, tools: new Set() };
}

/**
 * The `[tools]` table only. A hand-rolled reader rather than a TOML dependency:
 * this runs before any install, from a package that must stay dependency-free.
 */
export function parseMiseTools(text: string): Set<string> {
  const tools = new Set<string>();
  let inTools = false;
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (line.startsWith('#') || line === '') continue;
    if (line.startsWith('[')) {
      inTools = line === '[tools]';
      continue;
    }
    if (!inTools) continue;
    const match = /^["']?([A-Za-z0-9_.:@/-]+)["']?\s*=/.exec(line);
    if (match) tools.add(match[1] as string);
  }
  return tools;
}

/** The consumer's own workflow files, as `{ name, text }`. */
export function readCallers(root: string, io: ConsumerIo = defaultIo): Caller[] {
  const dir = path.join(root, '.github', 'workflows');
  return io
    .list(dir)
    .filter((name) => name.endsWith('.yml') || name.endsWith('.yaml'))
    .map((name) => ({ name, text: io.read(path.join(dir, name)) ?? '' }));
}

/**
 * Which reusable workflows this repository actually calls, e.g. `check.yml`.
 * This is what makes the report honest: a repo with no e2e caller must not be
 * told it is missing `.maestro/`.
 */
export function callersUse(callers: CallerText[]): Set<string> {
  const used = new Set<string>();
  const pattern = /shared-workflows\/\.github\/workflows\/([A-Za-z0-9._-]+\.yml)@/g;
  for (const { text } of callers) {
    for (const match of text.matchAll(pattern)) used.add(match[1] as string);
  }
  return used;
}

/**
 * Inputs the caller passes, keyed `<workflow>.yml:<input>`.
 *
 * Hand-rolled rather than a YAML parser, for the same reason as the mise reader.
 * It tracks which reusable workflow the current `with:` block belongs to by
 * remembering the most recent `uses:` at a shallower indent, which is the shape
 * every caller in the guide has. A `with:` written as a one-line flow mapping
 * (`with: { lint: false }`) is read too. A `with:` it cannot read at all (a
 * flow mapping over several lines, a nested value) records the workflow's
 * wildcard key, `<workflow>.yml:*`, as an expression: every toggle of that
 * workflow then reads as unknown, which `check()` reports and never blocks.
 * Falling back to the default instead would fail a caller for a gate it may
 * well have switched off - the false failure this parser must never cause.
 */
export function callerInputs(callers: CallerText[]): CallerInputs {
  const inputs: CallerInputs = new Map();
  for (const { text } of callers) {
    let workflow: string | null = null;
    let withIndent: number | null = null;
    for (const raw of text.split('\n')) {
      if (raw.trim() === '' || raw.trim().startsWith('#')) continue;
      const indent = raw.length - raw.trimStart().length;
      const uses = /^\s*uses:\s*\S*shared-workflows\/\.github\/workflows\/([A-Za-z0-9._-]+\.yml)@/.exec(raw);
      if (uses) {
        workflow = uses[1] as string;
        withIndent = null;
        continue;
      }
      if (workflow === null) continue;
      const withLine = /^\s*with:(.*)$/.exec(raw);
      if (withLine) {
        const inline = (withLine[1] as string).replace(/(^|\s+)#.*$/, '').trim();
        if (inline === '') {
          withIndent = indent;
          continue;
        }
        const pairs = flowMapping(inline);
        if (pairs === null) inputs.set(`${workflow}:*`, UNREADABLE_WITH);
        else for (const [key, value] of pairs) inputs.set(`${workflow}:${key}`, value);
        continue;
      }
      if (withIndent === null) {
        // A `uses:` is only followed by its own keys; anything at or above its
        // own indent has ended the job block.
        if (indent === 0) workflow = null;
        continue;
      }
      if (indent <= withIndent) {
        withIndent = null;
        if (indent === 0) workflow = null;
        continue;
      }
      const pair = /^\s*([A-Za-z0-9._-]+):\s*(.*)$/.exec(raw);
      if (pair) inputs.set(`${workflow}:${pair[1]}`, stripQuotes((pair[2] as string).trim()));
    }
  }
  return inputs;
}

/** What an unreadable `with:` records: an expression, so every toggle reads as unknown. */
export const UNREADABLE_WITH = '${{ with: is written in a form this parser does not read }}';

/**
 * The pairs of a one-line YAML flow mapping (`{ a: 1, b: 'x, y' }`), values
 * unquoted, or null for anything else: no braces, a nested mapping or
 * sequence, an unterminated quote, an item that is not `key: value`.
 */
export function flowMapping(text: string): [string, string][] | null {
  const body = /^\{(.*)\}$/.exec(text);
  if (!body) return null;
  const items: string[] = [];
  let item = '';
  let quote: string | null = null;
  for (const ch of body[1] as string) {
    if (quote) {
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") quote = ch;
    else if ('{}[]'.includes(ch)) return null;
    else if (ch === ',') {
      items.push(item);
      item = '';
      continue;
    }
    item += ch;
  }
  if (quote) return null;
  items.push(item);
  const pairs: [string, string][] = [];
  for (const raw of items) {
    if (raw.trim() === '') continue;
    const pair = /^\s*([A-Za-z0-9._-]+)\s*:\s*(.*?)\s*$/.exec(raw);
    if (!pair) return null;
    pairs.push([pair[1] as string, stripQuotes(pair[2] as string)]);
  }
  return pairs;
}

function stripQuotes(value: string): string {
  const match = /^(['"])(.*)\1$/.exec(value);
  return match ? (match[2] as string) : value;
}

// ---------------------------------------------------------------------------
// The calls themselves
// ---------------------------------------------------------------------------

/** The reusable workflows' interfaces, as `{ workflows: { 'x.yml': { inputs, secrets, outputs } } }`. */
export function readInterfaces(file = path.join(HERE, '..', '..', 'interfaces.json')): Interfaces {
  return JSON.parse(readFileSync(file, 'utf8')) as Interfaces;
}

const SHARED_USES = /^\s*uses:\s*\S*shared-workflows\/\.github\/workflows\/([A-Za-z0-9._-]+\.yml)@/;
const KEY_LINE = /^\s*([A-Za-z0-9._-]+):\s*(.*)$/;
const indentOf = (raw: string) => raw.length - raw.trimStart().length;
const isBlank = (raw: string) => raw.trim() === '' || raw.trim().startsWith('#');

/**
 * The keys of the mapping that starts after line `at`, as `Map(name -> raw value)`:
 * the lines at the first indent deeper than `parent`, up to the first line at
 * `parent` or shallower. Deeper lines are a value's own continuation (a block
 * scalar, a nested mapping) and are not keys of this one. A key whose value is
 * a block scalar also gets its text in `blocks`, when one is passed.
 */
function childKeys(
  lines: string[],
  at: number,
  parent: number,
  blocks: Map<string, string> | null = null,
): Map<string, string> {
  const keys = new Map<string, string>();
  let child: number | null = null;
  for (let i = at + 1; i < lines.length; i++) {
    const raw = lines[i] as string;
    if (isBlank(raw)) continue;
    const indent = indentOf(raw);
    if (indent <= parent) break;
    child ??= indent;
    if (indent !== child) continue;
    const pair = KEY_LINE.exec(raw);
    if (!pair) continue;
    const [, name, rest] = pair as unknown as [string, string, string];
    const value = rest.trim();
    keys.set(name, value);
    if (blocks && /^[|>][-+0-9]*$/.test(value)) blocks.set(name, blockText(lines, i, indent, value.charAt(0)));
  }
  return keys;
}

/**
 * The text of the block scalar whose header is on line `at`: every following
 * line deeper than `parent`, blank ones included, up to the first that is not.
 * A literal block (`|`) keeps its line breaks; a folded one (`>`) joins its
 * lines with spaces, which is all a one-paragraph JSON object needs.
 */
function blockText(lines: string[], at: number, parent: number, style: string): string {
  const body: string[] = [];
  for (let i = at + 1; i < lines.length; i++) {
    const raw = lines[i] as string;
    if (raw.trim() !== '' && indentOf(raw) <= parent) break;
    body.push(raw.trim());
  }
  while (body.length > 0 && body.at(-1) === '') body.pop();
  return style === '|' ? body.join('\n') : body.filter((line) => line !== '').join(' ');
}

/**
 * A `permissions:` value as a grant, `{ all, scopes }`: `all` is the level
 * `read-all` or `write-all` gives every scope (null otherwise), `scopes` maps
 * each scope the value names to its level. `value` is what follows the colon,
 * its comment dropped; `keys` gives the block mapping under it when that is
 * empty. `{}` grants nothing, and so does a one-line flow mapping that names
 * no scope. Anything else (an expression, a nested value) is
 * `{ unreadable: value }`, never guessed at.
 */
export function readGrant(value: string, keys: () => Map<string, string>): Grant {
  if (value === 'read-all' || value === 'write-all') return { all: value.slice(0, -'-all'.length), scopes: new Map() };
  const pairs =
    value === ''
      ? [...keys()].map(([scope, level]): [string, string] => [
          scope,
          stripQuotes(level.replace(/(^|\s+)#.*$/, '').trim()),
        ])
      : flowMapping(value);
  if (pairs === null) return { unreadable: value };
  return { all: null, scopes: new Map(pairs) };
}

/** The workflow's own top-level `permissions:`, as a grant, or null when it has none. */
function topLevelPermissions(lines: string[]): Grant | null {
  const at = lines.findIndex((raw) => raw.startsWith('permissions:'));
  if (at === -1) return null;
  return readGrant(
    (lines[at] as string)
      .slice('permissions:'.length)
      .replace(/(^|\s+)#.*$/, '')
      .trim(),
    () => childKeys(lines, at, 0),
  );
}

/**
 * Every job that calls a shared workflow, from the caller's text:
 * `{ file, job, workflow, with, secrets, permissions, workflowPermissions,
 * reads, unreadable }`. `with` maps each input to its raw YAML value; `secrets`
 * is a Set of names, or null when the job passes `secrets: inherit`;
 * `permissions` is the job's own `permissions:` and `workflowPermissions` the
 * file's top-level one, each a grant (`readGrant`) or null where there is none;
 * `reads` is the outputs of that job the file reads
 * (`needs.<job>.outputs.<name>`).
 *
 * Hand-rolled, like the rest of this file, and conservative in the same way: a
 * `with:` or `secrets:` written inline as a flow mapping is not parsed, and the
 * call is marked `unreadable` so it is skipped rather than failed for inputs it
 * seems not to pass.
 */
export function callerCalls(callers: Caller[]): CallerCall[] {
  const calls: CallerCall[] = [];
  for (const { name, text } of callers) {
    const lines = text.split('\n');
    const reads = new Map<string, Set<string>>();
    for (const match of text.matchAll(/\bneeds\.([\w-]+)\.outputs\.([\w-]+)/g)) {
      const [, job, output] = match as unknown as [string, string, string];
      const outputs = reads.get(job) ?? new Set();
      reads.set(job, outputs.add(output));
    }
    const jobsAt = lines.findIndex((raw) => /^jobs:\s*$/.test(raw));
    if (jobsAt === -1) continue;
    const workflowPermissions = topLevelPermissions(lines);
    let jobIndent: number | null = null;
    // The job being read: its workflow is null until its `uses:` line names one.
    let current: (Omit<CallerCall, 'workflow' | 'workflowPermissions' | 'reads'> & { workflow: string | null }) | null =
      null;
    let propIndent: number | null = null;
    const finish = () => {
      if (current?.workflow)
        calls.push({
          ...current,
          workflow: current.workflow,
          workflowPermissions,
          reads: reads.get(current.job) ?? new Set(),
        });
    };
    for (let i = jobsAt + 1; i < lines.length; i++) {
      const raw = lines[i] as string;
      if (isBlank(raw)) continue;
      const indent = indentOf(raw);
      if (indent === 0) break;
      jobIndent ??= indent;
      if (indent === jobIndent) {
        finish();
        const job = /^\s*([A-Za-z0-9_-]+):\s*$/.exec(raw);
        current = job
          ? {
              file: name,
              job: job[1] as string,
              workflow: null,
              with: new Map(),
              blocks: new Map(),
              secrets: new Set(),
              permissions: null,
              unreadable: false,
            }
          : null;
        propIndent = null;
        continue;
      }
      if (!current || indent < jobIndent) continue;
      propIndent ??= indent;
      if (indent !== propIndent) continue;
      const uses = SHARED_USES.exec(raw);
      if (uses) {
        current.workflow = uses[1] as string;
        continue;
      }
      const pair = KEY_LINE.exec(raw);
      if (!pair) continue;
      const value = (pair[2] as string).replace(/(^|\s+)#.*$/, '').trim();
      if (pair[1] === 'permissions') {
        current.permissions = readGrant(value, () => childKeys(lines, i, indent));
        continue;
      }
      if (pair[1] !== 'with' && pair[1] !== 'secrets') continue;
      if (pair[1] === 'secrets' && value === 'inherit') current.secrets = null;
      else if (value === '' || value === '{}') {
        const keys = childKeys(lines, i, indent, pair[1] === 'with' ? current.blocks : null);
        if (pair[1] === 'with') current.with = keys;
        else current.secrets = new Set(keys.keys());
      } else current.unreadable = true;
    }
    finish();
  }
  return calls;
}

/**
 * What a raw YAML scalar is, as far as an input's type is concerned:
 * `boolean`, `number`, `string`, or `unknown` - an expression decided at run
 * time, or an empty value - which no type check applies to.
 */
export function scalarType(raw: string): 'boolean' | 'number' | 'string' | 'unknown' {
  const value = /^['"]/.test(raw) ? raw : raw.replace(/(^|\s+)#.*$/, '').trim();
  if (value.includes('${{')) return 'unknown';
  if (value === '' || value === '~' || value === 'null') return 'unknown';
  if (/^['"]/.test(value) || /^[|>][-+0-9]*$/.test(value)) return 'string';
  if (/^(true|True|TRUE|false|False|FALSE)$/.test(value)) return 'boolean';
  if (/^[-+]?(\.[0-9]+|[0-9]+(\.[0-9]*)?)([eE][-+]?[0-9]+)?$/.test(value)) return 'number';
  return 'string';
}

/**
 * Why a call does not fit the interface its workflow declares, one sentence per
 * problem, or none. GitHub checks all of this only when the run starts, on
 * main, after the change merged - and a renamed output is worse: it reads as
 * empty, so a `!= 'false'` gate on it quietly runs every time.
 */
/**
 * What is wrong with an `environment-variables` value as build-env.sh will
 * read it, rendered here before any run: every `${{ toJSON(...) }}` stands for
 * a JSON string and every other `${{ ... }}` for a bare word, so a value that
 * only parses for some variable values fails now rather than on a release. The
 * rules are lib/env-validate.mts's, the ones build-env.sh applies;
 * `allowLowerCase` is env-json.sh's one difference, for the keys
 * publish-store.yml hands a fastlane lane.
 */
export function environmentVariablesProblems(
  text: string,
  { allowLowerCase = false }: { allowLowerCase?: boolean } = {},
): string[] {
  if (/["']\s*\$\{\{\s*toJSON\(/.test(text)) {
    return [
      'environment-variables quotes a ${{ toJSON(...) }}, which is a JSON string already: drop the quotes around it',
    ];
  }
  const rendered = text.replace(/\$\{\{\s*toJSON\([\s\S]*?\)\s*\}\}/g, '"x"').replace(/\$\{\{[\s\S]*?\}\}/g, 'x');
  try {
    validateEnvJson(rendered, 'environment-variables', { allowLowerCase });
    return [];
  } catch (e) {
    return [(e as Error).message.replace(/^::error::/, '')];
  }
}

/**
 * The text of an environment-variables value this check can read: a block
 * scalar's, or a quoted literal's. Null for anything else, an expression above
 * all, which only the run can resolve.
 */
export function environmentVariablesText(raw: string, block?: string): string | null {
  if (block !== undefined) return block;
  if (/^'.*'$/.test(raw)) return raw.slice(1, -1).replaceAll("''", "'");
  if (/^".*"$/.test(raw)) {
    try {
      return JSON.parse(raw) as string;
    } catch {
      return null;
    }
  }
  return null;
}

/** The workflows whose environment-variables may hold lower-case keys (scripts/release/env-json.sh). */
export const LOWER_CASE_ENVIRONMENT = ['publish-store.yml'];

export function callProblems(
  call: Pick<CallerCall, 'workflow' | 'with' | 'secrets' | 'reads'> & Partial<Pick<CallerCall, 'blocks'>>,
  face: WorkflowInterface | undefined,
): string[] {
  if (!face) return [`shared-workflows publishes no reusable ${call.workflow} at this version`];
  const problems: string[] = [];
  for (const [name, raw] of call.with) {
    const input = face.inputs[name];
    if (!input) {
      problems.push(`passes input ${name}, which ${call.workflow} does not declare`);
      continue;
    }
    const type = scalarType(raw);
    if (type !== 'unknown' && type !== input.type) {
      problems.push(`passes ${name} as a ${type} (${raw}), but ${call.workflow} declares it a ${input.type}`);
    }
    if (name === 'environment-variables') {
      const text = environmentVariablesText(raw, call.blocks?.get(name));
      const allowLowerCase = LOWER_CASE_ENVIRONMENT.includes(call.workflow);
      if (text !== null)
        for (const problem of environmentVariablesProblems(text, { allowLowerCase })) problems.push(problem);
    }
  }
  for (const [name, input] of Object.entries(face.inputs)) {
    if (input.required && !call.with.has(name)) problems.push(`does not pass ${name}, which ${call.workflow} requires`);
  }
  if (call.secrets !== null) {
    for (const name of call.secrets) {
      if (!face.secrets[name]) problems.push(`passes secret ${name}, which ${call.workflow} does not declare`);
    }
    for (const [name, secret] of Object.entries(face.secrets)) {
      if (secret.required && !call.secrets.has(name))
        problems.push(`does not pass secret ${name}, which ${call.workflow} requires`);
    }
  }
  for (const name of call.reads) {
    if (!face.outputs.includes(name)) problems.push(`reads output ${name}, which ${call.workflow} does not declare`);
  }
  return problems;
}

const CALL_FIX =
  "pass only the inputs and secrets the called workflow declares, every one it requires, each literal of the declared type, and read only the outputs it declares; the guide lists every workflow's interface";

/** The call rule as a requirement, so a finding reads, sums up and serializes like every other. */
const callRule = (label: string): CallRule => ({
  id: 'calls.interface',
  kind: 'call-interface',
  label,
  neededBy: 'every reusable workflow, at startup',
  fix: CALL_FIX,
  guide: 'inputs-outputs-and-secrets-per-workflow',
  severity: 'required',
});

/** One failure per problem in any call, or one pass naming how many calls fit. */
export function checkCalls(consumer: Pick<Consumer, 'callers'>, interfaces: Interfaces): Finding<CallRule>[] {
  const calls = callerCalls(consumer.callers);
  if (calls.length === 0) return [];
  const results: Finding<CallRule>[] = [];
  let checked = 0;
  for (const call of calls) {
    const label = `${call.file}: ${call.job} -> ${call.workflow}`;
    if (call.unreadable) {
      results.push({
        req: callRule(label),
        level: 'skip',
        reason: 'its with: or secrets: is an inline mapping this cannot read',
      });
      continue;
    }
    checked += 1;
    for (const reason of callProblems(call, interfaces.workflows[call.workflow])) {
      results.push({ req: callRule(label), level: 'fail', reason });
    }
  }
  if (!results.some((r) => r.level === 'fail')) {
    results.push({
      req: callRule('calls to shared workflows'),
      level: 'ok',
      detail: `${checked} within their workflows' interfaces`,
    });
  }
  return results;
}

// ---------------------------------------------------------------------------
// Deciding what applies
// ---------------------------------------------------------------------------

/**
 * Whether a requirement's gate is switched on, given what the caller passes:
 * `true`, `false`, or `'unknown'` for a toggle wired to an expression.
 *
 * `'unknown'` is its own answer rather than a guess in either direction. This
 * job blocks every other job in check.yml, so treating `${{ vars.X }}` as on
 * would let a repository that legitimately has that gate off be blocked by a
 * requirement it does not have - a false failure on ten jobs, from a value we
 * cannot read. Treating it as off would be the opposite mistake, and silence
 * about a gate that is in fact running. So it is reported, and never blocks:
 * `check()` turns an unknown-toggle finding into a warning whatever the
 * requirement's severity says.
 */
export function toggleOn(
  req: Pick<Requirement, 'toggle' | 'toggleValue' | 'defaultOn'>,
  inputs: CallerInputs,
): boolean | 'unknown' {
  if (!req.toggle) return true;
  const workflow = req.toggle.slice(0, req.toggle.indexOf(':'));
  const value = inputs.get(req.toggle) ?? inputs.get(`${workflow}:*`);
  if (value === undefined) return req.defaultOn;
  if (req.toggleValue === 'script-name') {
    if (value === '') return false;
    return value.includes('${{') ? 'unknown' : true;
  }
  if (value === 'false') return false;
  if (value === 'true') return true;
  return 'unknown';
}

/**
 * The requirement as this caller holds it. A toggle whose value names the
 * script (`toggleValue: script-name`, such as test-unit.yml's scripts-script)
 * set to another script makes that script the target; unset, empty or an
 * expression, the requirement is as the contract writes it.
 */
export function resolved<Rule extends Requirement>(req: Rule, inputs: CallerInputs): Rule {
  if (req.toggleValue !== 'script-name') return req;
  const value = inputs.get(req.toggle as string);
  if (value === undefined || value === '' || value.includes('${{')) return req;
  return { ...req, target: value };
}

/** How a toggle that is off reads: a script-name input is empty, a boolean one false. */
const offReason = (req: Requirement) => `${req.toggle} is ${req.toggleValue === 'script-name' ? 'empty' : 'off'}`;

/**
 * The profiles to check: an explicit override, else every profile whose
 * workflows the caller uses (contract.json's `profiles`, the one place that
 * maps a workflow to its profile). A repository that calls none of them is
 * checked against the profiles marked `withoutCaller`.
 */
export function activeProfiles(
  contract: Pick<Contract, 'profiles'>,
  uses: Set<string>,
  override?: string[] | null,
): Set<string> {
  if (override && override.length > 0) return new Set(override);
  const profiles = Object.entries(contract.profiles);
  const active = new Set(
    profiles.filter(([, profile]) => profile.workflows.some((name) => uses.has(name))).map(([name]) => name),
  );
  if (active.size > 0) return active;
  return new Set(profiles.filter(([, profile]) => profile.withoutCaller).map(([name]) => name));
}

// ---------------------------------------------------------------------------
// The checks
// ---------------------------------------------------------------------------

/**
 * The presets that exclude the `.workflows` checkout, by the config that
 * extends or calls them: each path an app may name, the current one first.
 * expo/biome is the path app-tooling 0.12 published the Biome preset under,
 * kept as an alias of presets/biome, so an app on it keeps passing while it
 * moves.
 */
export const WORKFLOWS_PRESETS: Record<string, string[]> = {
  'biome.json': ['presets/biome', 'expo/biome'],
  'jest.config.ts': ['expo/jest'],
  'oxlint.config.mts': ['presets/oxlint'],
};

/** Whether `file` exists under the consumer's app directory. */
const has = (consumer: Consumer, file: string) => consumer.io.exists(path.join(consumer.root, file));

/** One `.workflows` exclusion check, for both kinds that hold a configuration to it. */
function ignoresWorkflows(
  req: RequirementOf<'ignores-workflows' | 'ignores-workflows-or-narrow'>,
  consumer: Consumer,
): CheckResult {
  const text = consumer.io.read(path.join(consumer.root, req.target));
  // A config this repository does not have is not a finding: the consumer
  // does not use that tool, so nothing of ours can walk into its glob.
  if (text === null) return skip(`no ${req.target}`);
  if (text.includes('.workflows')) return ok();
  // A configuration that takes the exclusion from this package's Expo
  // preset names it nowhere itself. Which presets hold it is kept in the
  // package's own tests, and check-ignored-directories loads the real
  // configuration to confirm it.
  const preset = (WORKFLOWS_PRESETS[req.target] ?? []).find((name) =>
    new RegExp(`@blinkbitcoin/app-tooling/${name}(?:\\.json)?["'\`]`).test(text),
  );
  if (preset) return ok(`through ${preset}`);
  // The guide accepts a second answer for globbed tools: globs that never
  // reach in. A config with no tree-wide `**/` pattern cannot walk into a
  // sibling directory, so there is nothing for it to exclude. Checking this
  // rather than demanding the entry keeps the report free of a finding the
  // consumer would be right to ignore.
  if (req.kind === 'ignores-workflows-or-narrow' && !/["'`]\*\*\//.test(text)) {
    return ok('no tree-wide glob to exclude it from');
  }
  return missing(`${req.target} does not exclude .workflows`);
}

/**
 * The iOS platform this commit pins, from versions.json: `runner`, the
 * GitHub-hosted label whose image has the Xcode every iOS job selects, and
 * `xcode`, that Xcode's version.
 */
export function readIosPlatform(file = path.join(HERE, '..', '..', 'versions.json')): IosPlatform {
  return (JSON.parse(readFileSync(file, 'utf8')) as { platforms: { ios: IosPlatform } }).platforms.ios;
}

/**
 * A GitHub-hosted macOS image's label, and only a label GitHub hosts:
 * macos-<major> or macos-latest, each with the size suffixes GitHub offers
 * (-large, -xlarge, -intel), and the xcode-<major> family. A label that merely
 * starts with macos- (macos-26-tart, macos-runner) is a self-hosted runner's,
 * whatever its owner chose, and passes.
 */
export const HOSTED_MACOS = /^(?:macos-(?:latest|[0-9]+)(?:-(?:large|xlarge|intel))*|xcode-[0-9]+(?:-[a-z0-9]+)*)$/i;

/**
 * The runner labels a raw `with:` value names: the value itself when it is a
 * literal, and every string literal of an expression otherwise, so the
 * fallback of `${{ vars.X || 'macos-26' }}` is read as well as a bare
 * `macos-26`. A trailing comment and YAML's own quotes are dropped first.
 */
export function runnerLabels(raw: string): string[] {
  const quoted = /^(['"])(.*)\1(?:\s+#.*)?$/.exec(raw);
  let text = raw.replace(/(^|\s+)#.*$/, '').trim();
  if (quoted) {
    const [, quote, content] = quoted as unknown as [string, string, string];
    text = quote === "'" ? content.replaceAll("''", "'") : content;
  }
  if (!text.includes('${{')) return [text];
  return [...text.matchAll(/'((?:[^']|'')*)'/g)].map((m) => (m[1] as string).replaceAll("''", "'"));
}

/**
 * The labels of a raw `with:` value that name a GitHub-hosted macOS image
 * other than `runner`'s family (`xcode-27`, `xcode-27-xlarge`): an image
 * without the Xcode this commit pins.
 */
export function staleHostedLabels(raw: string, runner: string): string[] {
  const family = runner.toLowerCase();
  return runnerLabels(raw).filter((label) => {
    const name = label.toLowerCase();
    return HOSTED_MACOS.test(name) && name !== family && !name.startsWith(`${family}-`);
  });
}

/**
 * What each reusable workflow needs the job that calls it to grant, as
 * `{ workflows: { 'x.yml': { always, when } } }`: `always` the scopes GitHub
 * checks before it starts the run, `when` the ones a step needs only when the
 * caller passes an input (`{ input, is: 'true' | 'set', default, grants, why }`).
 * Generated from the workflows and shipped beside contract.json; a missing or
 * malformed table is a broken install, and says so naming the file.
 */
export function readCallerPermissions(
  file = path.join(HERE, '..', '..', 'caller-permissions.json'),
): CallerPermissions {
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    throw new Error(
      `::error::${file} is missing: check-contract reads from it what each reusable workflow needs its caller to grant. Reinstall @blinkbitcoin/app-tooling at the pinned commit`,
    );
  }
  let table: CallerPermissions | null;
  try {
    table = JSON.parse(text) as CallerPermissions | null;
  } catch (error) {
    throw new Error(`::error::${file} is not valid JSON: ${(error as Error).message}`, { cause: error });
  }
  if (typeof table?.workflows !== 'object' || table.workflows === null) {
    throw new Error(`::error::${file} has no "workflows" object, so it says nothing about what a caller must grant`);
  }
  return table;
}

/**
 * The token a job gets when neither it nor its workflow declares
 * `permissions:`: GitHub's default for a new repository (the restricted
 * setting). The repository's own setting decides in fact, and may be wider;
 * this family's rule is to declare permissions, so that nothing rests on it.
 */
export const DEFAULT_GRANT: Readonly<ReadableGrant> = Object.freeze({
  all: null,
  scopes: new Map([
    ['contents', 'read'],
    ['packages', 'read'],
    ['metadata', 'read'],
  ]),
});

const LEVEL_RANK: Record<string, number> = { none: 0, read: 1, write: 2 };
const rankOf = (level: string) => LEVEL_RANK[level] ?? 0;

/** The level a grant gives one scope: what it names, else what read-all or write-all gives, else none. */
export function grantedLevel(grant: ReadableGrant, scope: string): string {
  return grant.scopes.get(scope) ?? grant.all ?? 'none';
}

/**
 * The grant a calling job runs with, and where it comes from: its own
 * `permissions:`, which replaces the workflow's rather than adding to it; else
 * the workflow's top-level one; else the repository's default.
 */
export function effectiveGrant(call: Pick<CallerCall, 'permissions' | 'workflowPermissions'>): {
  grant: Grant;
  source: string;
} {
  if (call.permissions) return { grant: call.permissions, source: "the job's permissions:" };
  if (call.workflowPermissions)
    return { grant: call.workflowPermissions, source: "the workflow's top-level permissions:" };
  return {
    grant: DEFAULT_GRANT,
    source:
      "no permissions: in the job or the workflow, so the repository's default token setting decides; read as GitHub's default for a new repository (contents, packages and metadata read), and this family declares permissions instead",
  };
}

/**
 * Whether one `when` of the table applies to a call: `true`, `false`, or
 * `'maybe'` when only the run can say - the job passes the input as an
 * expression, or writes its `with:` inline where this does not read it. An
 * input the job leaves out takes the workflow's default.
 */
export function whenApplies(
  need: Pick<ConditionalNeed, 'input' | 'is' | 'default'>,
  call: Pick<CallerCall, 'with' | 'unreadable'>,
): boolean | 'maybe' {
  const raw = call.with.get(need.input);
  if (raw === undefined && call.unreadable) return 'maybe';
  const value = raw === undefined ? need.default : stripQuotes(raw.replace(/(^|\s+)#.*$/, '').trim());
  if (typeof value === 'string' && value.includes('${{')) return 'maybe';
  if (need.is === 'true') return value === true || (typeof value === 'string' && value.toLowerCase() === 'true');
  return typeof value === 'string' && value !== '';
}

/** One scope a call needs at a level, the condition it needs it under, and whether that holds. */
interface WantedScope {
  scope: string;
  level: string;
  need?: ConditionalNeed;
  applies: boolean | 'maybe';
}

/**
 * Every scope a call's grant falls short of, one sentence each. Per scope the
 * highest level the call surely needs (`always`, and each `when` that applies)
 * is held against the grant first; only when that is met is the highest level
 * it may need (a `when` decided at run time) held against it, as "may need".
 */
export function grantProblems(call: CallerCall, needs: WorkflowNeeds): string[] {
  const { grant, source } = effectiveGrant(call);
  const wanted: WantedScope[] = [
    ...Object.entries(needs.always ?? {}).map(([scope, level]) => ({ scope, level, applies: true })),
    ...(needs.when ?? []).flatMap((need) =>
      Object.entries(need.grants).map(([scope, level]) => ({ scope, level, need, applies: whenApplies(need, call) })),
    ),
  ].filter((entry) => entry.applies !== false);
  const problems: string[] = [];
  for (const scope of new Set(wanted.map((entry) => entry.scope))) {
    const granted = grantedLevel(grant as ReadableGrant, scope);
    const strongest = (entries: WantedScope[]) =>
      entries.reduce<WantedScope | null>(
        (best, entry) => (best === null || rankOf(entry.level) > rankOf(best.level) ? entry : best),
        null,
      );
    const sure = strongest(wanted.filter((entry) => entry.scope === scope && entry.applies === true));
    const possible = strongest(wanted.filter((entry) => entry.scope === scope && entry.applies === 'maybe'));
    const short = [sure, possible].find((entry) => entry !== null && rankOf(entry.level) > rankOf(granted));
    if (!short) continue;
    const verb = short.applies === true ? 'needs' : 'may need';
    let condition = '';
    if (short.need) {
      const raw = call.with.get(short.need.input);
      const decided =
        short.applies === 'maybe'
          ? raw === undefined
            ? ', and its with: is written inline, which this does not read'
            : `, and it passes ${short.need.input}: ${raw}, which only the run decides`
          : '';
      condition = ` when ${short.need.input} is ${short.need.is === 'true' ? 'true' : 'set'} (${short.need.why})${decided}`;
    }
    problems.push(
      `${call.file} (job ${call.job}, calling ${call.workflow}) ${verb} ${scope}: ${short.level}${condition}, and grants ${scope}: ${granted} (${source})`,
    );
  }
  return problems;
}

/** One check per kind, each given a requirement of its own kind. */
type Checkers = { [K in RequirementKind]: (req: RequirementOf<K>, consumer: Consumer) => CheckResult };

/**
 * The check for each requirement kind, as `kind -> (req, consumer) => { status,
 * reason }`, where `status` is ok | missing | skip. A new kind is one entry
 * here and its description in contract.json's `$schema-notes`; a row of any
 * other kind fails the run when the contract is read (`validateContract`).
 */
export const CHECKERS: Readonly<Checkers> = Object.freeze<Checkers>({
  'package-script': (req, consumer) =>
    consumer.scripts[req.target] ? ok() : missing(`no "${req.target}" script in package.json`),

  'package-dep': (req, consumer) => (consumer.deps[req.target] ? ok() : missing(`${req.target} is not a dependency`)),

  // The shared npm packages at the versions this commit pins, for the
  // profiles this caller runs (check() records them; checks and unit, the
  // profiles a repository with no caller is held to, otherwise) and its stack.
  'dev-dependency-pins': (_req, consumer) => {
    const app = { stack: consumer.stack.stack, profiles: consumer.profiles ?? new Set(['checks', 'unit']) };
    const drift = devDependencyDrift(consumer.pkg ?? {}, wantedDevDependencies(readDevDependencies(), app));
    return drift.length === 0 ? ok() : missing(drift.map(describeDevDependencyDrift).join('; '));
  },

  file: (req, consumer) => {
    const targets = req.target.map((file) => fastlanePath(file, consumer));
    const found = targets.find((file) => has(consumer, file));
    return found ? ok(found) : missing(`none of ${targets.join(', ')} exists`);
  },

  'dir-nonempty': (req, consumer) =>
    consumer.io.isNonEmptyDir(path.join(consumer.root, req.target))
      ? ok()
      : missing(`${req.target}/ is missing or empty`),

  'pinned-tool': (req, consumer) => {
    const { file, tools } = consumer.miseTools;
    if (file === null) return missing('no mise config (.mise.toml)');
    const absent = req.target.filter((tool) => !tools.has(tool));
    return absent.length === 0 ? ok(file) : missing(`${file} pins no ${absent.join(' or ')}`);
  },

  'ignores-workflows': ignoresWorkflows,
  'ignores-workflows-or-narrow': ignoresWorkflows,

  'caller-path': (req, consumer) => {
    const unresolved: string[] = [];
    for (const key of req.target) {
      const value = consumer.inputs.get(key);
      if (!value || value.includes('${{')) continue;
      if (!has(consumer, value)) unresolved.push(`${key} names ${value}, which does not exist`);
    }
    return unresolved.length === 0 ? ok() : missing(unresolved.join('; '));
  },

  'hosted-runner': (req, consumer) => {
    // A caller that still passes an older hosted image (macos-26, as the
    // guide once wrote it, or macos-latest) never reaches the default, and
    // select-xcode.sh stops its iOS job on a runner without the pinned
    // Xcode. A self-hosted label, or an expression with no hosted literal in
    // it, is the owner's to answer for, and passes.
    const { runner, xcode } = consumer.iosPlatform ?? readIosPlatform();
    const stale: string[] = [];
    for (const call of callerCalls(consumer.callers)) {
      const raw = call.with.get(req.target);
      if (raw === undefined) continue;
      for (const label of staleHostedLabels(raw, runner)) {
        stale.push(
          `${call.file} (job ${call.job}, calling ${call.workflow}) passes ${req.target}: ${raw}, and ${label} is a GitHub-hosted image without Xcode ${xcode}`,
        );
      }
    }
    return stale.length === 0 ? ok() : missing(stale.join('; '));
  },

  'caller-permissions': (_req, consumer) => {
    // A called workflow can only narrow the token its caller hands it, never
    // widen it. A job granting less than the called jobs declare gets a run
    // GitHub refuses before any job starts; less than a step needs, a 403 in
    // that step. The table is read only when there is a call to hold to it.
    const calls = callerCalls(consumer.callers);
    if (calls.length === 0) return ok();
    const table = consumer.callerPermissions ?? readCallerPermissions(consumer.callerPermissionsFile);
    const problems: string[] = [];
    const unread = [];
    for (const call of calls) {
      const needs = table.workflows[call.workflow];
      if (!needs) continue;
      const { grant } = effectiveGrant(call);
      if (grant.unreadable !== undefined)
        unread.push(`${call.file} (job ${call.job}) grants permissions: ${grant.unreadable}, which this does not read`);
      else problems.push(...grantProblems(call, needs));
    }
    if (problems.length > 0) return missing(problems.join('; '));
    return ok(unread.length > 0 ? unread.join('; ') : undefined);
  },

  'no-copy': (req, consumer) => {
    // The reverse of every other kind: something this family already ships,
    // which a consumer must therefore not hold. A copy is compared with the
    // original by nothing, so it drifts, and the next fix lands in one place
    // and not the other. The template carried seven of these for months.
    // The message names the shared one to use instead: neededBy up to its
    // first semicolon, which names what this family ships and where.
    const found = req.target.filter((file) => has(consumer, file));
    const [shared] = req.neededBy.split(';');
    return found.length === 0
      ? ok()
      : missing(
          `${found.join(', ')} ${found.length === 1 ? 'is a copy' : 'are copies'} of ${shared}: use that instead`,
        );
  },

  'one-pin': (_req, consumer) => {
    // One commit of shared-workflows everywhere: every workflow call, and each
    // of this family's packages in package.json and the lockfile. A pin bump
    // that moves one and not the others runs CI on one commit and a laptop on
    // another, and the contract below is then read from neither.
    const problems = pinProblems({
      callers: consumer.callers,
      pkg: consumer.pkg,
      lockfile: consumer.io.read(path.join(consumer.root, 'pnpm-lock.yaml')),
    });
    return problems.length === 0 ? ok() : missing(problems.join('; '));
  },

  // A bare app builds the ios/ and android/ it commits. One that is only
  // on a laptop is a build that works there and nowhere else.
  'tracked-dir': (req, consumer) =>
    consumer.io.tracked(consumer.root, req.target) ? ok() : missing(`git tracks nothing under ${req.target}/`),

  'file-mentions': (req, consumer) => {
    // A value a workflow hands the build, such as the Gradle properties the
    // Android lane signs with, that the app's own file never reads: the build
    // goes on without it and signs with whatever the file says instead. A
    // textual scan, like the lane kind's: it finds a name that is missing, and
    // claims no more than that.
    const file = req.files.find((candidate) => consumer.io.exists(path.join(consumer.root, candidate)));
    if (file === undefined) return missing(`no ${req.files.join(' or ')}`);
    const text = consumer.io.read(path.join(consumer.root, file)) ?? '';
    const absent = req.target.filter((name) => !text.includes(name));
    return absent.length === 0 ? ok(file) : missing(`${file} never mentions ${absent.join(', ')}`);
  },

  lane: (req, consumer) => {
    // A textual scan of <fastlane-directory>/**.rb, not a Ruby parse: enough to catch a
    // lane that was never written, and honest about being no more than that.
    const text = laneRuby(path.join(consumer.root, consumer.fastlaneDirectory), consumer.io);
    if (text === null) return skip(`no ${consumer.fastlaneDirectory}/`);
    // Named once each: the scan is not per platform, so a lane two platforms
    // need is either there for both or absent for both.
    const names = [...new Set(req.target.map((lane) => lane.split(':')[1] as string))];
    const absent = names.filter((lane) => !text.includes(`lane :${lane}`));
    return absent.length === 0
      ? ok()
      : missing(`${consumer.fastlaneDirectory}/ defines no lane named ${absent.join(', ')}`);
  },

  // The rule check-dependency-age applies weekly, offline here so it fails on
  // the pull request that adds a prerelease (lib/runtime-prereleases.mts).
  'runtime-prereleases': (_req, consumer) => {
    let rules: ReturnType<typeof dependencyAgeExceptions>;
    try {
      rules = dependencyAgeExceptions(readSection(consumer.root, 'dependencyAge', consumer.io.read));
    } catch (error) {
      return missing((error as Error).message);
    }
    const shipped = runtimePrereleases(consumer.pkg, rules, consumer.now);
    const unnamed = shipped.filter((entry) => !entry.allowed);
    if (unnamed.length > 0) {
      const each = unnamed.map(
        (entry) =>
          `${entry.name} ${entry.range} (${entry.field}${entry.rule ? `; its exception lapsed on ${entry.rule.until}` : ''})`,
      );
      return missing(`no dependencyAge exception in app-tooling.json allows ${each.join(', ')}`);
    }
    return ok(shipped.length > 0 ? `${shipped.length} allowed` : undefined);
  },

  'make-ci-reaches-ci': (req, consumer) => {
    // CI runs a gate `make ci` cannot reach: a developer has no one command
    // that makes the same checks CI does.
    const make = readMakefile(consumer.root, consumer.io);
    if (make === null) return skip('no Makefile');
    if (!make.rules.has(req.target)) return skip(`the Makefile has no ${req.target} target`);
    const targets = make.reachable(req.target);
    const recipes = [...targets].map((t) => make.rules.get(t)?.recipe ?? '').join('\n');
    const unreached = [...(consumer as CheckedConsumer).ciScripts.on].filter((name) => {
      const dashed = name.replaceAll(':', '-');
      return !(recipes.includes(name) || recipes.includes(dashed) || targets.has(dashed));
    });
    return unreached.length === 0
      ? ok()
      : missing(
          `CI runs ${unreached.map((n) => `"${n}"`).join(', ')}, and \`make ${req.target}\` does not reach ${unreached.length === 1 ? 'it' : 'them'}`,
        );
  },

  'ci-runs-make-ci': (req, consumer) => {
    // The other direction: `make ci` runs a gate no CI step runs, so a green
    // laptop claims coverage CI does not have. Every target it reaches with a
    // recipe of its own must be a CI script by its dashed name, or run only
    // pnpm scripts CI runs. An aggregate has no recipe; its prerequisites are
    // visited on their own.
    const make = readMakefile(consumer.root, consumer.io);
    if (make === null) return skip('no Makefile');
    if (!make.rules.has(req.target)) return skip(`the Makefile has no ${req.target} target`);
    const inCi = (consumer as CheckedConsumer).ciScripts.maybe;
    const dashed = new Set([...inCi].map((n) => n.replaceAll(':', '-')));
    const orphans: string[] = [];
    for (const target of make.reachable(req.target)) {
      const recipe = make.rules.get(target)?.recipe ?? '';
      if (recipe === '' || dashed.has(target)) continue;
      const scripts = [...recipe.matchAll(/pnpm (?:run )?([A-Za-z0-9:_-]+)/g)].map((m) => m[1] as string);
      if (scripts.length === 0) orphans.push(target);
      for (const s of scripts) if (!inCi.has(s)) orphans.push(`${target} (pnpm ${s})`);
    }
    return orphans.length === 0
      ? ok()
      : missing(`\`make ${req.target}\` runs ${orphans.join(', ')}, and no CI step does`);
  },

  'lane-environment': (req, consumer) => {
    // A lane reading an environment variable the lane workflow never passes
    // gets an empty string, and fastlane uploads the empty value.
    const text = laneRuby(path.join(consumer.root, consumer.fastlaneDirectory), consumer.io);
    if (text === null) return skip(`no ${consumer.fastlaneDirectory}/`);
    const prefix = req.prefix;
    const read = new Set(
      [...text.matchAll(/ENV(?:\.fetch\(|\[)\s*['"]([A-Z0-9_]+)['"]/g)]
        .map((m) => m[1] as string)
        .filter((n) => n.startsWith(prefix)),
    );
    const unknown = [...read].filter((n) => !req.target.includes(n)).toSorted();
    return unknown.length === 0
      ? ok(`${read.size} ${prefix}* names`)
      : missing(`the lanes read ${unknown.join(', ')}, which publish-store.yml does not pass`);
  },
});

/** Whether this version has a check for `kind`. Own keys only, so `toString` is not a kind. */
const knownKind = (kind: string) => Object.hasOwn(CHECKERS, kind);

/** The one error line for requirements of a kind this version has no check for. */
function unknownKindError(requirements: Requirement[]): Error {
  const each = requirements
    .map((r) => `${r.id ?? JSON.stringify(r.target)} (kind ${JSON.stringify(r.kind)})`)
    .join(', ');
  return new Error(
    `::error::contract.json has a requirement of a kind this check-contract has no check for, which would otherwise check nothing: ${each} (known kinds: ${Object.keys(CHECKERS).join(', ')})`,
  );
}

/**
 * The contract, refused as a whole when any requirement's kind has no check.
 * A typo in a kind, or a kind added to contract.json before its check, would
 * otherwise switch that rule off for every consumer with nothing going red; so
 * the run fails before any rule runs, naming each such requirement.
 */
export function validateContract(contract: Contract): Contract {
  const unknown = contract.requirements.filter((r) => !knownKind(r.kind));
  if (unknown.length > 0) throw unknownKindError(unknown);
  return contract;
}

/**
 * `{ status, reason }` for one requirement, from its kind's check. A kind with
 * no check throws the same error `validateContract` does: it is never skipped.
 */
export function checkRequirement(req: Requirement, consumer: Consumer): CheckResult {
  if (!knownKind(req.kind)) throw unknownKindError([req]);
  // The kind picks the one check that takes this requirement, which the compiler cannot follow.
  const checker = CHECKERS[req.kind] as (req: Requirement, consumer: Consumer) => CheckResult;
  return checker(req, consumer);
}

/** A Makefile's rules, and the targets a `make TARGET` reaches. */
export interface Makefile {
  rules: Map<string, { deps: string[]; recipe: string }>;
  reachable(target: string): Set<string>;
}

/**
 * The consumer's Makefile as `{ rules, reachable(target) }`: each rule's
 * prerequisites and recipe text, and every target a `make TARGET` reaches by
 * following prerequisites. Parsed, not run - running `make` here would run the
 * gates themselves. `null` when there is no Makefile. Its `include` and
 * `-include` lines are followed to the files that exist, so a gate defined in a
 * shared `.mk` fragment is part of what `make ci` reaches.
 */
export function readMakefile(root: string, io: ConsumerIo = defaultIo): Makefile | null {
  const text = expandIncludes(path.join(root, 'Makefile'), (file: string) => io.read(file), root);
  if (text === null) return null;
  const rules: Makefile['rules'] = new Map();
  let current: { deps: string[]; recipe: string } | null = null;
  for (const line of text.split('\n')) {
    // `target: dep dep ## description`. A recipe line is indented, so a line
    // with leading whitespace is never a rule, and `:=` is an assignment.
    const rule = /^([A-Za-z0-9_-]+):([^=]*)$/.exec(line);
    if (rule) {
      const [, target, rest] = rule as unknown as [string, string, string];
      const rhs = (rest.split('##')[0] as string).trim();
      current = { deps: rhs ? rhs.split(/\s+/) : [], recipe: '' };
      rules.set(target, current);
      continue;
    }
    if (current && /^\s/.test(line) && line.trim() !== '') {
      current.recipe += `${line}\n`;
    } else if (!/^\s/.test(line) && line.trim() !== '' && !line.startsWith('#')) {
      current = null;
    }
  }
  const reachable = (start: string) => {
    const seen = new Set<string>();
    const walk = (t: string) => {
      if (seen.has(t)) return;
      seen.add(t);
      for (const d of rules.get(t)?.deps ?? []) walk(d);
    };
    walk(start);
    return seen;
  };
  return { rules, reachable };
}

/**
 * The package scripts CI runs for this caller, from the contract itself: every
 * script requirement of an active profile marked `makeCi` (the check and
 * test-unit workflows) whose toggle is on. `on` holds the toggles known to be on; `maybe` adds
 * the ones wired to an expression, so neither direction of the gate-set check
 * fails on a value it cannot read.
 */
export function ciScripts(
  contract: Contract,
  uses: Set<string>,
  inputs: CallerInputs,
  profiles?: string[] | null,
  stack: string | null = null,
): CiScripts {
  const active = activeProfiles(contract, uses, profiles);
  const on = new Set<string>();
  const maybe = new Set<string>();
  for (const req of contract.requirements) {
    if (req.kind !== 'package-script') continue;
    if (!contract.profiles[req.profile].makeCi || !active.has(req.profile)) continue;
    if (req.stack && stack && req.stack !== stack) continue;
    const state = toggleOn(req, inputs);
    const { target } = resolved(req, inputs);
    if (state === true) on.add(target);
    if (state !== false) maybe.add(target);
  }
  return { on, maybe };
}

/**
 * A contract path under `fastlane/`, moved under the callers'
 * fastlane-directory; any other path as it is.
 */
function fastlanePath(file: string, consumer: Consumer): string {
  return file.startsWith('fastlane/') ? `${consumer.fastlaneDirectory}${file.slice('fastlane'.length)}` : file;
}

// The lanes this package ships. An app's Fastfile is one import of the package's,
// so the lanes it runs are not under its fastlane/ directory: the lane scans read
// them from here, as the text they would have been had the app held a copy.
const PACKAGE_FASTLANE = fileURLToPath(new URL('../../fastlane', import.meta.url));
const IMPORTS_PACKAGE_LANES = /@blinkbitcoin\/app-tooling\/fastlane\/Fastfile/;

/**
 * The Ruby of the lanes a consumer runs: its own fastlane directory, plus this
 * package's Fastfile and lanes when its Fastfile imports them. `null` still
 * means "no fastlane directory at all".
 */
function laneRuby(dir: string, io: ConsumerIo): string | null {
  const own = collectRuby(dir, io);
  if (own === null || !IMPORTS_PACKAGE_LANES.test(own)) return own;
  const lanes = path.join(PACKAGE_FASTLANE, 'lanes');
  const packaged = [
    path.join(PACKAGE_FASTLANE, 'Fastfile'),
    ...defaultIo
      .list(lanes)
      .filter((name) => name.endsWith('.rb'))
      .map((name) => path.join(lanes, name)),
  ];
  // These files ship with this program, so an unreadable one is a broken install
  // and should say so rather than read as empty.
  return `${own}${packaged.map((file) => `${readFileSync(file, 'utf8')}\n`).join('')}`;
}

function collectRuby(dir: string, io: ConsumerIo, depth = 0): string | null {
  const entries = io.list(dir);
  if (entries.length === 0 && depth === 0) return null;
  let text = '';
  for (const entry of entries) {
    const full = path.join(dir, entry);
    if (entry.endsWith('.rb') || entry === 'Fastfile') text += `${io.read(full) ?? ''}\n`;
    // Below the top level this always returns text: only an empty fastlane/
    // itself is `null`, meaning "no fastlane at all".
    else if (depth < 2 && io.isNonEmptyDir(full)) text += collectRuby(full, io, depth + 1);
  }
  return text;
}

const ok = (detail?: string): CheckResult => ({ status: 'ok', detail });
const missing = (reason: string): CheckResult => ({ status: 'missing', reason });
const skip = (reason: string): CheckResult => ({ status: 'skip', reason });

/**
 * Every requirement, resolved against one consumer, which then holds the active
 * profiles and the scripts CI runs (`CheckedConsumer`).
 */
export function check(
  contract: Contract,
  consumer: Consumer,
  { profiles }: { profiles?: string[] | null } = {},
): Finding<Requirement>[] {
  const active = activeProfiles(contract, consumer.uses, profiles);
  consumer.profiles = active;
  const { stack, reason } = consumer.stack;
  consumer.ciScripts = ciScripts(contract, consumer.uses, consumer.inputs, profiles, stack);
  return contract.requirements.map((row): Finding<Requirement> => {
    const req = resolved(row, consumer.inputs);
    if (!active.has(req.profile)) {
      return { req, level: 'skip', reason: `${req.profile} workflows are not called from this repository` };
    }
    if (req.stack && req.stack !== stack) {
      return {
        req,
        level: 'skip',
        reason: `only the ${req.stack} stack needs it, and this repository is ${stack} (${reason})`,
      };
    }
    // One workflow, or a list of them: the leaf and the pipeline that calls it.
    const workflows = [req.workflow ?? []].flat();
    if (workflows.length > 0 && !workflows.some((name) => consumer.uses.has(name))) {
      return { req, level: 'skip', reason: `${workflows.join(' or ')} is not called from this repository` };
    }
    const on = toggleOn(req, consumer.inputs);
    if (on === false) {
      return { req, level: 'skip', reason: offReason(req) };
    }
    const result = checkRequirement(req, consumer);
    if (result.status === 'ok') return { req, level: 'ok', detail: result.detail };
    if (result.status === 'skip') return { req, level: 'skip', reason: result.reason };
    if (on === 'unknown') {
      return {
        req,
        level: 'warn',
        reason: `${result.reason} - and ${req.toggle} is an expression this cannot evaluate, so it is reported rather than blocked`,
      };
    }
    return { req, level: req.severity === 'required' ? 'fail' : 'warn', reason: result.reason };
  });
}

// ---------------------------------------------------------------------------
// Reporting
// ---------------------------------------------------------------------------

export function formatResult(result: Finding): string {
  const { req, level, reason, detail } = result;
  const name = nameOf(req);
  if (level === 'ok') return `ok    ${name}${detail ? ` (${detail})` : ''}`;
  if (level === 'skip') return `skip  ${name}: ${reason}`;
  const label = level === 'fail' ? 'FAIL' : 'warn';
  return `${label}  ${name}: ${reason}. Fix: ${req.fix}`;
}

/**
 * How a finding is named. A rule whose target is not the thing it is about -
 * `make ci` for the gate-set rules, a list of names for the lane rule - carries
 * a `label` of its own.
 */
function nameOf(req: Requirement | CallRule) {
  if (req.label) return req.label;
  return Array.isArray(req.target) ? req.target[0] : req.target;
}

/** The consumer guide at the pin consumers call, for a link to one of its sections. */
export const GUIDE = 'https://github.com/blinkbitcoin/shared-workflows/blob/v0/docs/consumer-guide.md';

/** The stack line every report starts with, so a skipped row's reason is never a surprise. */
export const stackLine = ({ stack, reason }: NativeStack) => `native stack: ${stack} (${reason})`;

export function summaryTable(results: Finding[], stack: NativeStack | null = null): string {
  const notable = results.filter((r) => r.level === 'fail' || r.level === 'warn');
  const lines = ['## Consumer contract', ''];
  if (stack) lines.push(`Native stack: **${stack.stack}** (${stack.reason}).`, '');
  if (notable.length === 0) {
    lines.push('Every requirement of the workflows this repository calls is satisfied.', '');
    return lines.join('\n');
  }
  lines.push('| | Requirement | Needed by | What to do |', '| --- | --- | --- | --- |');
  for (const { req, level, reason } of notable) {
    const name = req.label ?? (Array.isArray(req.target) ? req.target.join(' / ') : req.target);
    const icon = level === 'fail' ? '**blocked**' : 'degraded';
    // A reason may quote a caller's expression, `||` and all: escaped, so the
    // pipe stays in its cell instead of starting another.
    lines.push(
      `| ${icon} | \`${name}\`<br>${reason.replaceAll('|', '\\|')} | ${req.neededBy} | ${req.fix} [Contract](${GUIDE}#${req.guide}) |`,
    );
  }
  lines.push(
    '',
    `A **blocked** row fails the job that needs it. A degraded row does not: shared-workflows has a fallback, so the gate runs, but not the one this repository defined.`,
    '',
  );
  return lines.join('\n');
}

/**
 * The package.json scripts and caller inputs that would clear every failure,
 * after the stack they were judged against: a wrong stack is the one mistake
 * that makes every other line of it wrong.
 */
export function skeleton(results: Finding[], stack: NativeStack | null = null): string {
  const failed = results.filter((r) => r.level === 'fail');
  const scripts = failed.filter((r) => r.req.kind === 'package-script');
  const deps = failed.filter((r) => r.req.kind === 'package-dep');
  const toggles = failed.filter((r) => r.req.toggle && r.req.defaultOn);
  const lines: string[] = [];
  if (stack) {
    const other = stack.stack === 'expo' ? 'bare' : 'expo';
    lines.push(
      `Judged as the ${stack.stack} stack (${stack.reason}). If this repository is ${other}, pass native-stack: ${other} to the workflows that take it.`,
      '',
    );
  }
  if (scripts.length > 0) {
    lines.push('Either add these to package.json:', '', '  "scripts": {');
    lines.push(scripts.map((r) => `    "${r.req.target}": "echo TODO && exit 1"`).join(',\n'));
    lines.push('  }', '');
  }
  if (deps.length > 0) {
    lines.push(`Add these as devDependencies: ${deps.map((r) => r.req.target).join(', ')}`, '');
  }
  if (toggles.length > 0) {
    const byWorkflow = new Map<string, string[]>();
    for (const { req } of toggles) {
      const [workflow, input] = (req.toggle as string).split(':') as [string, string];
      const list = byWorkflow.get(workflow) ?? [];
      list.push(`${input}: ${req.toggleValue === 'script-name' ? "''" : 'false'}`);
      byWorkflow.set(workflow, list);
    }
    lines.push('Or turn the gates off in your caller until you have them:', '');
    for (const [workflow, list] of byWorkflow) {
      lines.push(`  # the job calling ${workflow}`);
      lines.push('    with:');
      for (const input of new Set(list)) lines.push(`      ${input}`);
    }
    lines.push('');
  }
  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

/** The command line of `check-contract`. */
export interface ContractOptions {
  root: string;
  /** The profiles --profile names, or null for the ones the callers switch on. */
  profiles: string[] | null;
  json: boolean;
  skeleton: boolean;
  nativeStack: string;
}

export function parseArgs(argv: string[], cwd = process.cwd()): ContractOptions {
  const options: ContractOptions = { root: cwd, profiles: null, json: false, skeleton: false, nativeStack: '' };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--root') options.root = argv[++i] as string;
    else if (arg === '--profile')
      options.profiles = (argv[++i] as string)
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
    else if (arg === '--json') options.json = true;
    else if (arg === '--skeleton') options.skeleton = true;
    else if (arg === '--native-stack') options.nativeStack = argv[++i] ?? '';
    else throw new Error(`::error::unknown argument: ${arg}`);
  }
  return options;
}

/** Where the program's output goes: a stream, or anything with its `write`. */
export interface Writable {
  write(text: string): unknown;
}

/** What the program touches outside itself. */
export interface ContractEnvironment {
  io: ConsumerIo;
  stdout: Writable;
  stderr: Writable;
  env: NodeJS.ProcessEnv;
  cwd: string;
  contractFile?: string | undefined;
  callerPermissionsFile?: string | undefined;
}

/**
 * The whole program, returning its exit code. Everything it touches outside
 * itself arrives through the second argument, so the tests run every path of
 * it in-process; the defaults are the real process. `cwd` is the root checked
 * when there is no `--root`, `contractFile` the contract read, this
 * package's own contract.json unless given, and `callerPermissionsFile` the
 * table of what each workflow needs its caller to grant, this package's own
 * caller-permissions.json unless given.
 */
export function main(
  argv: string[],
  {
    io = defaultIo,
    stdout = process.stdout,
    stderr = process.stderr,
    env = process.env,
    cwd = process.cwd(),
    contractFile,
    callerPermissionsFile,
  }: Partial<ContractEnvironment> = {},
): number {
  if (answerHelp(argv, import.meta.url, (text: string) => stdout.write(`${text}\n`))) return 0;
  // Every throw below is already a finished ::error:: line - an unreadable
  // package.json, an unknown argument, a contract row of an unknown kind.
  // Printing the message and nothing else is the whole point of this file: a
  // node stack trace here would be the same failure it exists to replace.
  try {
    return run(argv, { io, stdout, stderr, env, cwd, contractFile, callerPermissionsFile });
  } catch (error) {
    stderr.write(`${(error as Error).message}\n`);
    return 1;
  }
}

function run(
  argv: string[],
  { io, stdout, stderr, env, cwd, contractFile, callerPermissionsFile }: ContractEnvironment,
): number {
  const options = parseArgs(argv, cwd);
  const contract = readContract(contractFile);
  // A profile name with a typo matches no requirement, so every check would be
  // skipped and the run would end "every requirement is satisfied" - a green
  // answer to a question nobody asked. Refuse it instead.
  const unknown = (options.profiles ?? []).filter((p) => !Object.hasOwn(contract.profiles, p));
  if (unknown.length > 0) {
    throw new Error(
      `::error::unknown profile(s): ${unknown.join(', ')} (known: ${Object.keys(contract.profiles).join(', ')})`,
    );
  }
  const consumer = readConsumer(path.resolve(options.root), io, { nativeStack: options.nativeStack });
  consumer.callerPermissionsFile = callerPermissionsFile;
  const results: Finding[] = [
    ...check(contract, consumer, { profiles: options.profiles }),
    ...checkCalls(consumer, readInterfaces()),
  ];

  if (!options.json) stdout.write(`${stackLine(consumer.stack)}\n`);
  if (options.json) {
    stdout.write(
      `${JSON.stringify(
        results.map(({ req, level, reason, detail }) => ({ id: req.id, level, reason, detail })),
        null,
        2,
      )}\n`,
    );
  } else {
    for (const result of results) {
      if (result.level === 'skip' && !env.WORKFLOWS_CONTRACT_VERBOSE) continue;
      stdout.write(`${formatResult(result)}\n`);
    }
  }

  const failures = results.filter((r) => r.level === 'fail');
  const warnings = results.filter((r) => r.level === 'warn');

  if (env.GITHUB_STEP_SUMMARY) {
    io.append?.(env.GITHUB_STEP_SUMMARY, `${summaryTable(results, consumer.stack)}\n`);
  }

  if (!options.json) {
    if (failures.length > 0 && options.skeleton) stdout.write(`\n${skeleton(results, consumer.stack)}`);
    const parts = [];
    if (failures.length > 0) parts.push(`${failures.length} blocked`);
    if (warnings.length > 0) parts.push(`${warnings.length} degraded`);
    stdout.write(
      parts.length > 0
        ? `\n${parts.join(', ')}. See ${GUIDE}\n`
        : '\nEvery requirement of the workflows this repository calls is satisfied.\n',
    );
  }

  if (failures.length > 0) {
    stderr.write(
      `::error::consumer contract: ${failures.length} requirement(s) of the workflows this repository calls are not met\n`,
    );
    return 1;
  }
  return 0;
}

/**
 * Whether the module at `moduleUrl` was run as a program, given the script path
 * node was started with (`process.argv[1]`), rather than imported.
 *
 * `realpathSync`, not `path.resolve` alone: node resolves symlinks when it
 * loads a module, so `import.meta.url` is the real path while `process.argv[1]`
 * is whatever the caller typed. Any symlink anywhere in that path made the two
 * differ, and the comparison then quietly said "imported" - the program
 * produced no output and exited 0. A gate that silently passes is worse than
 * one that fails, and this one runs behind a `bash .workflows/...` path that a
 * consumer is free to make a link.
 */
export function isProgram(moduleUrl: string, scriptPath: string | undefined): boolean {
  if (!scriptPath) return false;
  try {
    return fileURLToPath(moduleUrl) === realpathSync(path.resolve(scriptPath));
  } catch {
    return false;
  }
}

// `exitCode`, not `process.exit()`: the process ends on its own once stdout has
// drained, so a long report piped to a slow reader is never cut short.
if (isProgram(import.meta.url, process.argv[1])) process.exitCode = main(process.argv.slice(2));
