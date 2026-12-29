#!/usr/bin/env node
// Fails when a pinned dependency is older than its age limit while a newer
// release exists. A pin older than its limit is fine while it is still the
// newest release: the limit is how long a pin may lag, not how old it may be.
//
//   check-dependency-age [--root DIR] [--package-json FILE]... [--versions-json FILE]
//                        [--flake-lock FILE]
//                        [--dev | --dev-only] [--dev-days N] [--runtime-days N]
//                        [--dev-cooldown-days N] [--runtime-cooldown-days N]
//                        [--patch-cooldown-days N] [--registry URL]
//
//   --root DIR            check DIR/package.json, and DIR/flake.lock when there
//                         is one; with no file named at all, ./package.json and
//                         ./flake.lock are checked
//   --package-json FILE   check this package.json; give it again for another
//   --versions-json FILE  also check a versions.json against the GitHub release
//                         dates of each pin's `release` (`repository`,
//                         `tagPrefix`, `tagSeparator` when its tags write the
//                         version with another character, `v3_3_0`, and
//                         `nameIncludes` when only some releases count as
//                         newer, Node's "(LTS)"): every `tools` entry, every
//                         `mise` entry with a version of its own, and each
//                         `shell` entry that has a `release` (MAESTRO_VERSION);
//                         an `npm:` entry against the npm registry instead
//   --flake-lock FILE     also check a Nix flake.lock: each github input of the
//                         flake's own, as development (lib/flake-age.mjs says
//                         how a branch and a release branch are dated)
//   --dev                 count every dependency of the package.json files as a
//                         development one (a file of tools, not an app)
//   --dev-only            read only `devDependencies`, leaving the runtime
//                         ones to another check (wins over --dev)
//   --dev-days N          the limit for a development dependency (default 90)
//   --runtime-days N      the limit for a runtime dependency (default 30)
//   --dev-cooldown-days N how old a newer minor or major release must be
//                         before it counts, for a development dependency
//                         (default 7)
//   --runtime-cooldown-days N  the same for a runtime dependency (default 7)
//   --patch-cooldown-days N  how old a newer patch (the same major and minor)
//                         must be before it counts, for either kind (default 1)
//   --registry URL        the npm registry the publish dates are read from
//                         (default https://registry.npmjs.org)
//
// A pin that names a line rather than one release (`3.3`, a mise entry the
// tool resolves to its newest patch, or a major alone, `26`) is as old as the
// line's first release, and a newer line counts as newer: staying on a line is
// staying behind. A release source with `nameIncludes` counts a newer release
// only when its GitHub release name holds that text: Node names each release
// "(LTS)", "(Current)" or "(Alpha)", and an odd major never reaches LTS, so
// Node 26 goes stale only once an LTS major newer than it is past the limit.
//
// `dependencies` and `optionalDependencies` are runtime: what ships in an app.
// `devDependencies`, and the tools of a versions.json, are development. A
// newer minor or major release inside its cooldown does not count yet: the
// same 7 days Dependabot waits before it proposes one. A patch (the same major
// and minor) waits 1 day, as in Dependabot: short, because a patch is most
// often a fix, but not none, because a hijacked package's bad release is most
// often a patch too, and a day is usually enough for it to be pulled.
// An `npm:` alias (`npm:typescript@7.1.0-beta`) is checked as the package it
// names. Only an exact version has an age, so a range (`^1.2.3`)
// or another source (`workspace:`, `github:`) is skipped with a note.
//
// Newer means a higher version, out of its cooldown and not deprecated, a new
// major included:
// a breaking change is no reason to stay behind. Against a stable pin only
// stable releases count. Against a
// prerelease pin (`7.1.0-beta`) a higher stable release counts, and so does a
// higher prerelease on the same channel (`7.1.0-beta.2`, `7.2.0-beta`) or on a
// later stage of alpha, beta, rc (`7.1.0-rc`); a nightly channel (`dev`,
// `next`) counts only against a pin on that channel.
//
// A runtime dependency whose spec names a prerelease (`2.0.0-beta.3`, or a
// range from one, `^2.0.0-beta5`, in `dependencies` or `optionalDependencies`)
// is a decision about what ships, so it fails until a rule below names it with
// its reason, stale or not (lib/runtime-prereleases.mjs, the rule the
// contract's runtime-prereleases row applies on every pull request too); a
// development one, a tool or a flake input may be a prerelease freely. A rule
// with the prerelease's `version` (or the whole range) makes each move to
// another prerelease a decision again, and a stable pin retires it.
//
// Exceptions are rules in the `dependencyAge` section of app-tooling.json under
// --root (lib/config.mjs): `{ "name", "reason", "version"?, "until"? }`, `*`
// in a name matching any run of characters (`expo-*`, for the packages an Expo
// SDK fixes). A stale pin a rule matches is held: printed with the reason and
// not counted. A rule with a `version` holds the pin only at that version, so
// moving the pin retires it; one past its `until` day holds nothing and is
// named. A rule that matches no pin, or holds nothing stale, is noted, so it
// can be removed.
//
// GITHUB_TOKEN, when set, authenticates the GitHub API calls (the anonymous
// rate limit is 60 an hour). Exits 1 when any pin is stale; 2 on a usage
// error, or a registry or network error, which the message names; 0 otherwise.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { type DependencyAgeException, dependencyAgeExceptions, readSection } from '../lib/config.mts';
import { type FlakeLock, type FlakePin, flakePins, flakeVerdict, type LockedFlakePin } from '../lib/flake-age.mts';
import { isProgram } from '../lib/is-program.mts';
import {
  allows,
  lapsed,
  nameMatches,
  type Prerelease,
  prereleaseIn,
  prereleaseRule,
} from '../lib/runtime-prereleases.mts';
import { answerHelp } from '../lib/usage.mts';

const DAY = 86_400_000;
const SEMVER = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;
const STAGES = ['alpha', 'beta', 'rc'];
const GITHUB_API = 'https://api.github.com';

const OPTIONS = {
  root: { type: 'string' },
  'package-json': { type: 'string', multiple: true },
  'versions-json': { type: 'string' },
  'flake-lock': { type: 'string' },
  dev: { type: 'boolean', default: false },
  'dev-only': { type: 'boolean', default: false },
  'dev-days': { type: 'string', default: '90' },
  'runtime-days': { type: 'string', default: '30' },
  'dev-cooldown-days': { type: 'string', default: '7' },
  'runtime-cooldown-days': { type: 'string', default: '7' },
  'patch-cooldown-days': { type: 'string', default: '1' },
  registry: { type: 'string', default: 'https://registry.npmjs.org' },
} as const;

/** A semantic version as `{ text, core: [major, minor, patch], pre: [identifiers] }`, or null. */
/** A version or a release line, taken apart; `line` holds a line's own parts. */
export interface Version {
  text: string;
  core: number[];
  pre: string[];
  line?: number[];
}

/** One release of a package or tool. */
export interface Release {
  version: Version;
  date: Date;
  prerelease: boolean;
  name?: string;
}

/** Where a tool's releases are, as `versions.json` names it. */
export interface ReleaseSource {
  repository?: string;
  tagPrefix?: string;
  tagSeparator?: string;
  nameIncludes?: string;
}

/** What this reads of `versions.json`. */
export interface VersionsTable {
  tools?: Record<string, { version: string; release?: ReleaseSource }>;
  mise?: { tool: string; version?: string; release?: ReleaseSource }[];
  shell?: { name: string; value: string; release?: ReleaseSource }[];
}

/** What this reads of a `package.json`. */
export interface PackageManifest {
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}

/** Which dependency field a pin came from, as the limits tell them apart. */
export type Kind = 'dev' | 'runtime';

/** A version pinned in a `package.json` or in `versions.json`. A pin with a `skip` has no age. */
export interface RegistryPin {
  source: 'npm' | 'github';
  file: string;
  kind: Kind;
  name: string;
  spec?: string;
  registryName?: string;
  version?: Version;
  skip?: string;
  prerelease?: Prerelease | null;
  repository?: string;
  tagPrefix?: string;
  tagSeparator?: string;
  nameIncludes?: string;
}

/** One pinned version, wherever it is pinned; a flake input is never a runtime dependency. */
export type Pin = RegistryPin | (FlakePin & { spec?: undefined; registryName?: undefined; prerelease?: undefined });

/** A pin of an npm package with an exact version. */
export type NpmPin = RegistryPin & { registryName: string; version: Version };

/** A pin of a tool released on GitHub. */
export type GithubPin = RegistryPin & {
  version: Version;
  repository: string;
  tagPrefix: string;
  tagSeparator: string;
  nameIncludes: string;
};

/** When the pinned version came out, and every release of it. */
export interface Releases {
  pinnedDate: Date;
  releases: Release[];
}

/** How far one pin lags. */
export interface Verdict {
  pinnedDate: Date;
  pinnedText?: string;
  age: number;
  newest: { version: { text: string }; date: Date } | null;
  stale: boolean;
}

/** What `checkPin` says of one pin; a skipped or prerelease pin has no verdict. */
export interface Result extends Partial<Verdict> {
  pin: Pin;
  status: 'ok' | 'stale' | 'held' | 'skipped' | 'allowed' | 'prerelease';
  rule?: DependencyAgeException;
  limitDays?: number;
}

/** The arguments, parsed. */
export interface Options {
  files: string[];
  flakeLock: string | undefined;
  configRoot: string;
  versionsJson: string | undefined;
  allDev: boolean;
  devOnly: boolean;
  limits: Record<Kind, { days: number; cooldown: number }>;
  patchCooldownDays: number;
  registry: string;
}

/** The arguments and the exceptions the configuration file holds. */
export type CheckOptions = Options & { rules: DependencyAgeException[] };

/** What this needs of an answer to `fetch`. */
export interface FetchResponse {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}

/** What this needs of `fetch`. */
export type Fetch = (url: string, init: { headers: Record<string, string> }) => Promise<FetchResponse>;

export function parseVersion(text: string): Version | null {
  const match = SEMVER.exec(text);
  if (!match) return null;
  return {
    text,
    core: [Number(match[1]), Number(match[2]), Number(match[3])],
    pre: match[4] ? match[4].split('.') : [],
  };
}

function compareIdentifiers(a: string, b: string) {
  const aNumeric = /^\d+$/.test(a);
  const bNumeric = /^\d+$/.test(b);
  if (aNumeric && bNumeric) return Number(a) - Number(b);
  if (aNumeric !== bNumeric) return aNumeric ? -1 : 1;
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

/** Semantic version precedence: negative when `a` comes first, 0 when equal, positive after. */
export function compareVersions(a: Version, b: Version): number {
  for (let i = 0; i < 3; i++) if (a.core[i] !== b.core[i]) return (a.core[i] as number) - (b.core[i] as number);
  if (a.pre.length === 0 || b.pre.length === 0) return b.pre.length - a.pre.length;
  for (let i = 0; i < Math.min(a.pre.length, b.pre.length); i++) {
    const order = compareIdentifiers(a.pre[i] as string, b.pre[i] as string);
    if (order !== 0) return order;
  }
  return a.pre.length - b.pre.length;
}

/** The channel of a prerelease: its first identifier, lower case (`beta` for 7.1.0-beta.2). */
const channel = (version: Version) => (version.pre.length > 0 ? (version.pre[0] as string).toLowerCase() : '');

/**
 * Whether a release counts as newer than the pin. `prerelease` is the
 * release's own flag: its version's prerelease part, or GitHub's mark.
 */
export function countsAsNewer(candidate: Version, prerelease: boolean, pinned: Version): boolean {
  if (compareVersions(candidate, pinned) <= 0) return false;
  if (!prerelease) return true;
  if (pinned.pre.length === 0) return false;
  const want = channel(pinned);
  const got = channel(candidate);
  if (got === want) return true;
  return STAGES.includes(want) && STAGES.indexOf(got) > STAGES.indexOf(want);
}

/**
 * The verdict on one pin: its age in whole days, the newest release that
 * counts as newer (or null), and whether the pin is stale.
 */
export function assess({
  pinned,
  pinnedDate,
  releases,
  now,
  limitDays,
  cooldownDays,
  patchCooldownDays,
}: {
  pinned: Version;
  pinnedDate: Date;
  releases: Release[];
  now: number;
  limitDays: number;
  cooldownDays: number;
  patchCooldownDays: number;
}): { age: number; newest: Release | null; stale: boolean } {
  const age = Math.floor((now - pinnedDate.getTime()) / DAY);
  let newest: Release | null = null;
  for (const release of releases) {
    if (!countsAsNewer(release.version, release.prerelease, pinned)) continue;
    // A patch (the same major and minor, not a prerelease) has a cooldown of its own.
    const patch =
      !release.prerelease && release.version.core[0] === pinned.core[0] && release.version.core[1] === pinned.core[1];
    if ((now - release.date.getTime()) / DAY < (patch ? patchCooldownDays : cooldownDays)) continue;
    if (newest === null || compareVersions(release.version, newest.version) > 0) newest = release;
  }
  return { age, newest, stale: newest !== null && age > limitDays };
}

/**
 * One dependency of a package.json: the package it resolves to (an `npm:`
 * alias names another), and its exact version, or `skip` saying why it has none.
 */
export function parsePin(
  name: string,
  spec: string,
): Pick<RegistryPin, 'name' | 'version' | 'skip'> & { registryName: string } {
  const alias = /^npm:((?:@[^/@]+\/)?[^@]+)@(.+)$/.exec(spec);
  const registryName = alias ? (alias[1] as string) : name;
  const version = parseVersion((alias ? (alias[2] as string) : spec).replace(/^=/, ''));
  if (!version) return { name, registryName, skip: `${spec} is not an exact version, so it has no age` };
  return { name, registryName, version };
}

/**
 * The pins of one package.json, each with its kind (runtime or dev) and any
 * exception: `allDev` counts every one as dev, `devOnly` reads devDependencies alone.
 */
export function packagePins(
  manifest: PackageManifest,
  file: string,
  { allDev = false, devOnly = false }: { allDev?: boolean; devOnly?: boolean } = {},
): Pin[] {
  const fields: [keyof PackageManifest, Kind][] = devOnly
    ? [['devDependencies', 'dev']]
    : [
        ['dependencies', 'runtime'],
        ['optionalDependencies', 'runtime'],
        ['devDependencies', 'dev'],
      ];
  const pins: Pin[] = [];
  for (const [field, kind] of fields) {
    for (const [name, spec] of Object.entries(manifest[field] ?? {})) {
      const shipped = !allDev && kind === 'runtime';
      pins.push({
        source: 'npm',
        file,
        kind: shipped ? kind : 'dev',
        spec,
        prerelease: shipped ? prereleaseIn(spec) : null,
        ...parsePin(name, spec),
      });
    }
  }
  return pins;
}

/**
 * A line (`3.3`, `26`) as a version every release of it precedes: the parts it
 * leaves open are infinite, so 3.3.14 is not newer than `3.3` and 3.4.0 is.
 * Null when `text` is not a line.
 */
export function parseLine(text: string | number): Version | null {
  const match = /^(\d+)(?:\.(\d+))?$/.exec(String(text));
  if (!match) return null;
  const parts = match
    .slice(1)
    .filter((part) => part !== undefined)
    .map(Number);
  return { text: String(text), core: [...parts, Infinity, Infinity].slice(0, 3), pre: [], line: parts };
}

/**
 * One versions.json pin read against GitHub releases, or a pin skipped with the
 * reason. An `npm:` tool is read against the npm registry instead, as its
 * package: npm is where mise installs it from, and a project's GitHub tags need
 * not spell the npm version (TypeScript tags 7.1.0-beta as v7.1-beta).
 */
function releasePin(name: string, text: string, release: ReleaseSource | undefined, file: string): RegistryPin {
  if (name.startsWith('npm:')) return { source: 'npm', file, kind: 'dev', ...parsePin(name, `${name}@${text}`) };
  const pin: RegistryPin = { source: 'github', file, kind: 'dev', name };
  const version = parseVersion(String(text)) ?? parseLine(text);
  if (!version) return { ...pin, skip: `${text} is not a version or a line, so it has no age` };
  if (!release?.repository)
    throw new Error(`${file}: ${name} has no release.repository, so its release dates cannot be read`);
  return {
    ...pin,
    version,
    repository: release.repository,
    tagPrefix: release.tagPrefix ?? '',
    tagSeparator: release.tagSeparator ?? '.',
    nameIncludes: release.nameIncludes ?? '',
  };
}

/**
 * The pins of a versions.json, read against GitHub releases: each `tools`
 * entry, each `mise` entry with a version of its own (one with `tool` takes
 * the tools entry's), and each `shell` entry with a `release`.
 */
export function toolPins(table: VersionsTable, file: string): Pin[] {
  const pins: Pin[] = [];
  for (const [name, tool] of Object.entries(table.tools ?? {}))
    pins.push(releasePin(name, tool.version, tool.release, file));
  for (const entry of table.mise ?? [])
    if (entry.version !== undefined) pins.push(releasePin(entry.tool, entry.version, entry.release, file));
  for (const entry of table.shell ?? [])
    if (entry.release !== undefined) pins.push(releasePin(entry.name, entry.value, entry.release, file));
  return pins;
}

function wholeDays(values: Record<string, unknown>, name: string) {
  const text = values[name] as string;
  if (!/^\d+$/.test(text)) throw new Error(`--${name} takes a whole number of days, not ${text}`);
  return Number(text);
}

/** The command line, as the files to read, the limits and the registry. Throws on a usage error. */
export function parseOptions(argv: string[], cwd: string): Options {
  const { values } = parseArgs({ args: argv, options: OPTIONS, strict: true, allowPositionals: false });
  const files = (values['package-json'] ?? []).map((file) => path.resolve(cwd, file));
  const root = path.resolve(cwd, values.root ?? '.');
  const named = files.length > 0 || values['versions-json'] !== undefined || values['flake-lock'] !== undefined;
  const atRoot = values.root !== undefined || !named;
  if (atRoot) files.push(path.join(root, 'package.json'));
  let flakeLock = values['flake-lock'] === undefined ? undefined : path.resolve(cwd, values['flake-lock']);
  if (flakeLock === undefined && atRoot && existsSync(path.join(root, 'flake.lock')))
    flakeLock = path.join(root, 'flake.lock');
  return {
    files,
    flakeLock,
    configRoot: root,
    versionsJson: values['versions-json'] === undefined ? undefined : path.resolve(cwd, values['versions-json']),
    allDev: values.dev,
    devOnly: values['dev-only'],
    limits: {
      dev: { days: wholeDays(values, 'dev-days'), cooldown: wholeDays(values, 'dev-cooldown-days') },
      runtime: { days: wholeDays(values, 'runtime-days'), cooldown: wholeDays(values, 'runtime-cooldown-days') },
    },
    patchCooldownDays: wholeDays(values, 'patch-cooldown-days'),
    registry: values.registry.replace(/\/+$/, ''),
  };
}

/** The text of `file`, or null when there is none. */
function readText(file: string): string | null {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

function readJson(file: string): unknown {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    throw new Error(`cannot read ${file}: ${(error as Error).message}`, { cause: error });
  }
}

/** Every pin the options name, in the order the files were given, then versions.json, then flake.lock. */
export function collectPins(
  options: Pick<Options, 'files'> & Partial<Pick<Options, 'versionsJson' | 'flakeLock' | 'allDev' | 'devOnly'>>,
): Pin[] {
  const pins: Pin[] = options.files.flatMap((file) => packagePins(readJson(file) as PackageManifest, file, options));
  if (options.versionsJson !== undefined)
    pins.push(...toolPins(readJson(options.versionsJson) as VersionsTable, options.versionsJson));
  if (options.flakeLock !== undefined)
    pins.push(...flakePins(readJson(options.flakeLock) as FlakeLock, options.flakeLock));
  return pins;
}

/** The headers of every GitHub API request, the token's when there is one. */
const githubHeaders = (token: string | undefined): Record<string, string> => ({
  accept: 'application/vnd.github+json',
  'user-agent': 'check-dependency-age',
  'x-github-api-version': '2022-11-28',
  ...(token ? { authorization: `Bearer ${token}` } : {}),
});

/** GET `url` as JSON, naming `what` in the error when the network or the server fails. */
async function getJson(fetchImpl: Fetch, url: string, headers: Record<string, string>, what: string): Promise<unknown> {
  let response: FetchResponse;
  try {
    response = await fetchImpl(url, { headers });
  } catch (error) {
    throw new Error(`network error reading ${what} (${url}): ${(error as Error).message}`, { cause: error });
  }
  if (!response.ok) throw new Error(`reading ${what}: ${url} answered ${response.status}`);
  try {
    return await response.json();
  } catch (error) {
    throw new Error(`reading ${what}: ${url} did not answer JSON (${(error as Error).message})`, { cause: error });
  }
}

/** The pin's publish date and every release of its package, from the npm registry's `time` field. */
export async function npmReleases(
  pin: Pick<NpmPin, 'registryName' | 'version'>,
  registry: string,
  fetchImpl: Fetch,
): Promise<Releases> {
  const url = `${registry}/${pin.registryName.replace('/', '%2f')}`;
  const what = `the npm registry entry of ${pin.registryName}`;
  const document = (await getJson(fetchImpl, url, { accept: 'application/json' }, what)) as {
    time?: Record<string, string>;
    versions?: Record<string, { deprecated?: string }>;
  };
  const time = document.time ?? {};
  const published = time[pin.version.text];
  if (!published) throw new Error(`registry error: ${pin.registryName}@${pin.version.text} is not in ${registry}`);
  const releases: Release[] = [];
  for (const [text, manifest] of Object.entries(document.versions ?? {})) {
    const version = parseVersion(text);
    if (!version || !time[text] || manifest.deprecated) continue;
    releases.push({ version, date: new Date(time[text]), prerelease: version.pre.length > 0 });
  }
  return { pinnedDate: new Date(published), releases };
}

/**
 * The pin's release date and the repository's latest 100 releases, drafts and
 * tags without the tool's prefix left out, and so are releases whose name lacks
 * the pin's `nameIncludes`. A pin older than those 100 is read by its own tag.
 */
/** What this reads of a release as the GitHub API answers it. */
interface GithubRelease {
  draft?: boolean;
  published_at?: string | null;
  tag_name: string;
  prerelease?: boolean;
  name?: string | null;
}

export async function githubReleases(
  pin: Pick<GithubPin, 'repository' | 'version' | 'tagPrefix' | 'tagSeparator' | 'nameIncludes'>,
  token: string | undefined,
  fetchImpl: Fetch,
): Promise<Releases> {
  const headers = githubHeaders(token);
  const base = `${GITHUB_API}/repos/${pin.repository}/releases`;
  const what = `the releases of ${pin.repository}`;
  const list = (await getJson(fetchImpl, `${base}?per_page=100`, headers, what)) as GithubRelease[];
  const releases: (Release & { name: string })[] = [];
  for (const release of list) {
    if (release.draft || !release.published_at || !release.tag_name.startsWith(pin.tagPrefix)) continue;
    // Some projects write the version with underscores (Ruby's v3_3_0).
    const version = parseVersion(release.tag_name.slice(pin.tagPrefix.length).replaceAll('_', '.'));
    if (!version) continue;
    releases.push({
      version,
      date: new Date(release.published_at),
      prerelease: release.prerelease || version.pre.length > 0,
      name: release.name ?? '',
    });
  }
  // A line is as old as its first release: the lowest stable one in it.
  const first = pin.version.line ? [...pin.version.line, 0, 0].slice(0, 3) : null;
  const own = first
    ? releases.find((release) => !release.prerelease && release.version.core.every((part, i) => part === first[i]))
    : releases.find((release) => compareVersions(release.version, pin.version) === 0);
  // Only the releases whose name holds `nameIncludes` count as newer; the pin's own date may come from any.
  const counting = releases.filter((release) => release.name.includes(pin.nameIncludes));
  if (own) return { pinnedDate: own.date, releases: counting };
  const tag = `${pin.tagPrefix}${(first ? first.join('.') : pin.version.text).replaceAll('.', pin.tagSeparator)}`;
  const tagged = `the release ${tag} of ${pin.repository}`;
  const release = (await getJson(fetchImpl, `${base}/tags/${tag}`, headers, tagged)) as GithubRelease;
  if (!release.published_at)
    throw new Error(`registry error: the release ${tag} of ${pin.repository} has no publish date`);
  return { pinnedDate: new Date(release.published_at), releases: counting };
}

export { nameMatches };

/**
 * The first rule for `pin`: one whose name matches the pin's (or, for an
 * alias, the package it names) and whose version, when given, is the pin's.
 */
export function ruleFor(
  pin: { name: string; registryName?: string | undefined; version?: { text: string } | undefined },
  rules: DependencyAgeException[],
): DependencyAgeException | undefined {
  return rules.find(
    (rule) =>
      (nameMatches(rule.name, pin.name) ||
        (pin.registryName !== undefined && nameMatches(rule.name, pin.registryName))) &&
      (rule.version === undefined || rule.version === (pin.version as { text: string }).text),
  );
}

/** A runtime prerelease's verdict: `allowed` by a rule that has not lapsed, else `prerelease`. */
function shippedVerdict(pin: Pin, rules: DependencyAgeException[], now: number): Result {
  // Only a package.json pin names a prerelease, and it has its spec.
  const rule = prereleaseRule(pin.name, pin.spec as string, pin.prerelease as Prerelease, rules);
  return { pin, status: allows(rule, now) ? 'allowed' : 'prerelease', rule };
}

/**
 * The verdict on one pin: skipped, ok, stale, or held (stale, by a rule that
 * has not lapsed); a runtime prerelease that is not stale (a range has no
 * age) is `prerelease` with no rule for it and `allowed` with one.
 */
export async function checkPin(
  pin: Pin,
  options: CheckOptions,
  { fetch: fetchImpl, token, now }: { fetch: Fetch; token?: string | undefined; now: number },
): Promise<Result> {
  if (pin.skip) return pin.prerelease ? shippedVerdict(pin, options.rules, now) : { pin, status: 'skipped' };
  const { days: limitDays, cooldown: cooldownDays } = options.limits[pin.kind];
  let verdict: Verdict;
  if (pin.source === 'flake') {
    const get = (url: string, what: string) => getJson(fetchImpl, url, githubHeaders(token), what);
    verdict = await flakeVerdict(pin as LockedFlakePin, { get, now, limitDays, cooldownDays });
  } else {
    const { pinnedDate, releases } =
      pin.source === 'npm'
        ? await npmReleases(pin as NpmPin, options.registry, fetchImpl)
        : await githubReleases(pin as GithubPin, token, fetchImpl);
    verdict = {
      pinnedDate,
      ...assess({
        pinned: pin.version as Version,
        pinnedDate,
        releases,
        now,
        limitDays,
        cooldownDays,
        patchCooldownDays: options.patchCooldownDays,
      }),
    };
  }
  const rule = ruleFor(pin, options.rules);
  const holds = allows(rule, now);
  if (!verdict.stale && pin.prerelease) return { ...shippedVerdict(pin, options.rules, now), limitDays, ...verdict };
  return { pin, status: verdict.stale ? (holds ? 'held' : 'stale') : 'ok', rule, limitDays, ...verdict };
}

const day = (date: Date) => date.toISOString().slice(0, 10);

/** The pin's name as a reader looks for it: an alias with the package it names, a tool or flake input with its repository. */
export function label(
  pin: Pick<Pin, 'source' | 'name' | 'file' | 'registryName'> & { repository?: string | undefined },
): string {
  if (pin.source !== 'npm') return `${pin.name} (${pin.repository ?? path.basename(pin.file)})`;
  return pin.registryName === pin.name ? pin.name : `${pin.name} (npm:${pin.registryName})`;
}

/** The line printed for a result, or null for a pin within its limit. */
export function formatResult(result: Result): string | null {
  const { pin, status } = result;
  if (status === 'ok') return null;
  if (status === 'skipped') return `  skipped  ${label(pin)}: ${pin.skip}`;
  if (status === 'prerelease') {
    return (
      `  PRERELEASE ${label(pin)} ${pin.prerelease?.range} is a prerelease among the runtime dependencies: ` +
      'pin a stable release, or name it in the dependencyAge section of app-tooling.json with the reason it ships'
    );
  }
  if (status === 'allowed')
    return `  allowed  ${label(pin)} ${pin.prerelease?.range}, a prerelease that ships: ${result.rule?.reason}`;
  // Every other status carries a verdict with a newer release.
  const { pinnedDate, newest } = result as Verdict & { newest: NonNullable<Verdict['newest']> };
  const line =
    `${label(pin)} ${result.pinnedText ?? (pin as { version: { text: string } }).version.text} (${day(pinnedDate)}) is ${result.age} days old; ` +
    `newer: ${newest.version.text} (${day(newest.date)}); limit ${result.limitDays} days for a ${pin.kind} dependency`;
  return status === 'held' ? `  held     ${line}; held: ${result.rule?.reason}` : `  STALE    ${line}`;
}

/**
 * A note for each rule that is not doing its job: past its `until` day, holding
 * no pin at all, or matching pins none of which is stale.
 */
export function ruleNotes(
  rules: DependencyAgeException[],
  results: Pick<Result, 'rule' | 'status'>[],
  now: number,
): string[] {
  const notes: string[] = [];
  for (const rule of rules) {
    const what = `the dependencyAge exception "${rule.name}"${rule.version === undefined ? '' : ` at ${rule.version}`}`;
    const matched = results.filter((result) => result.rule === rule);
    if (lapsed(rule, now))
      notes.push(`  note     ${what} lapsed on ${rule.until}; renew it with a reason or move the pin`);
    else if (matched.length === 0) notes.push(`  note     ${what} matches no pin; it can go`);
    else if (!matched.some((result) => result.status === 'held' || result.status === 'allowed')) {
      notes.push(`  note     ${what} holds nothing stale; it can go`);
    }
  }
  return notes;
}

/**
 * The whole program, returning its exit code. The clock, fetch, the
 * environment and both output streams arrive through the second argument, so
 * the tests run every path in-process and never reach the network.
 */
/** What `main` reads and writes, each replaceable in a test. */
export interface DependencyAgeIo {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  fetch?: Fetch;
  now?: number;
  stdout?: { write(text: string): unknown };
  stderr?: { write(text: string): unknown };
}

export async function main(
  argv: string[],
  {
    cwd = process.cwd(),
    env = process.env,
    fetch: fetchImpl = globalThis.fetch,
    now = Date.now(),
    stdout = process.stdout,
    stderr = process.stderr,
  }: DependencyAgeIo = {},
): Promise<number> {
  if (answerHelp(argv, import.meta.url, (text) => stdout.write(`${text}\n`))) return 0;
  let options: CheckOptions;
  let pins: Pin[];
  try {
    const parsed = parseOptions(argv, cwd);
    pins = collectPins(parsed);
    const rules: DependencyAgeException[] = dependencyAgeExceptions(
      readSection(parsed.configRoot, 'dependencyAge', readText),
    );
    options = { ...parsed, rules };
  } catch (error) {
    stderr.write(`check-dependency-age: ${(error as Error).message} (check-dependency-age --help shows the usage)\n`);
    return 2;
  }
  const results: Result[] = [];
  try {
    for (const pin of pins)
      results.push(await checkPin(pin, options, { fetch: fetchImpl, token: env.GITHUB_TOKEN, now }));
  } catch (error) {
    stderr.write(`check-dependency-age: ${(error as Error).message}\n`);
    return 2;
  }
  for (const result of results) {
    const line = formatResult(result);
    if (line !== null) stdout.write(`${line}\n`);
  }
  for (const note of ruleNotes(options.rules, results, now)) stdout.write(`${note}\n`);
  const count = (status: Result['status']) => results.filter((result) => result.status === status).length;
  const names = (status: Result['status']) =>
    results
      .filter((result) => result.status === status)
      .map((result) => result.pin.name)
      .join(', ');
  if (count('stale') > 0) {
    stderr.write(
      `::error::${count('stale')} pinned versions are older than their limit while a newer release exists: ${names('stale')}\n`,
    );
  }
  if (count('prerelease') > 0) {
    stderr.write(
      `::error::${count('prerelease')} runtime dependencies are prereleases no dependencyAge exception names: ${names('prerelease')}\n`,
    );
  }
  if (count('stale') + count('prerelease') > 0) return 1;
  const checked = results.length - count('skipped');
  const allowed = count('allowed') > 0 ? `, ${count('allowed')} prerelease(s) allowed` : '';
  stdout.write(
    `dependency ages ok (${checked} checked, ${count('held')} held${allowed}, ${count('skipped')} skipped)\n`,
  );
  return 0;
}

if (isProgram(import.meta.url, process.argv[1])) process.exitCode = await main(process.argv.slice(2));
