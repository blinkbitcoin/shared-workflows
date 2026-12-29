// What an app's package.json takes from this package, and is held to: the
// exact versions of the npm packages the shared checks need (the table in
// sync/dev-dependencies/package.json, which Dependabot moves), and the command of
// each script the contract requires. sync-tooling writes both; the contract's
// dev-dependency-pins row and package-script rows check them.
// The npm packages the shared checks need in an app, at the exact versions
// sync/dev-dependencies/package.json pins (Dependabot moves that file), and the
// ones tied to the Expo SDK, which `expo install` picks the version of.
import { readFileSync } from 'node:fs';
import type { DependencyField } from './pin.mts';

const DEV_DEPENDENCIES_FILE = new URL('../../sync/dev-dependencies/package.json', import.meta.url);

/** What the sync reads of an app's package.json; every other key passes through. */
export interface PackageJson {
  name?: string;
  version?: string;
  packageManager?: string;
  bin?: string | Record<string, string>;
  scripts?: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  workspaces?: string[] | { packages?: string[]; [key: string]: unknown };
  overrides?: unknown;
  [key: string]: unknown;
}

/** What an app must be to take a package; checks when `profile` is unset. */
export interface Condition {
  stack?: string;
  profile?: string;
}

/** An app as a condition reads it: its stack and the contract profiles it runs. */
export interface App {
  stack: string;
  profiles: ReadonlySet<string>;
}

/** The shared dev dependencies, as readDevDependencies gives them. */
export interface DevDependencies {
  pins: Record<string, string>;
  when: Record<string, Condition>;
  expoInstall: Record<string, Condition>;
  allowBuilds: string[];
}

/** A package an app takes, at its shared version. */
export interface WantedDependency {
  name: string;
  version: string;
}

/** A package off its shared version; `have` is null when the app lacks it. */
export interface Drift {
  name: string;
  have: string | null;
  want: string;
  field: DependencyField;
}

/** sync/dev-dependencies/package.json, as far as it is read here. */
interface DevDependenciesFile {
  devDependencies: Record<string, string>;
  appTooling: {
    when: Record<string, Condition>;
    expoInstall: Record<string, Condition>;
    allowBuilds: Record<string, string>;
  };
}

/**
 * The shared dev dependencies, as `{ pins, when, expoInstall, allowBuilds }`:
 * `pins` maps a package to its exact version, `when` and `expoInstall` map a
 * package to the condition an app must meet to take it (`{ stack?, profile? }`,
 * profile checks when unset), and `allowBuilds` names the packages in their
 * tree whose build scripts pnpm must be allowed to run (lib/sync-workspace.mts).
 */
export function readDevDependencies(file: string | URL = DEV_DEPENDENCIES_FILE): DevDependencies {
  const pkg = JSON.parse(readFileSync(file, 'utf8')) as DevDependenciesFile;
  return {
    pins: pkg.devDependencies,
    when: pkg.appTooling.when,
    expoInstall: pkg.appTooling.expoInstall,
    allowBuilds: Object.keys(pkg.appTooling.allowBuilds),
  };
}

/**
 * Whether a condition holds for an app, given as `{ stack, profiles }`: the
 * stack it is (expo or bare) and the set of contract profiles it runs.
 */
export const applies = (condition: Condition, { stack, profiles }: App): boolean =>
  (!condition.stack || condition.stack === stack) && profiles.has(condition.profile ?? 'checks');

/** The pinned packages an app takes, as `[{ name, version }]`. */
export function wantedDevDependencies(devDependencies: DevDependencies, app: App): WantedDependency[] {
  return Object.entries(devDependencies.pins)
    .filter(([name]) => applies(devDependencies.when[name] as Condition, app))
    .map(([name, version]) => ({ name, version }));
}

/** The packages tied to the Expo SDK an app takes: none for a bare app. */
export function wantedExpoPackages(devDependencies: DevDependencies, app: App): string[] {
  return Object.entries(devDependencies.expoInstall)
    .filter(([, condition]) => applies({ ...condition, stack: 'expo' }, app))
    .map(([name]) => name);
}

const FIELDS: readonly DependencyField[] = ['devDependencies', 'dependencies'];

/**
 * Each wanted package the app has at another version or not at all, as
 * `{ name, have, want, field }`: `have` is null when it is missing, and `field`
 * is where it is, devDependencies when nowhere. The versions are compared as
 * written, so `^2.6.9` is not 2.6.9: an app takes the exact version.
 */
export function devDependencyDrift(pkg: PackageJson, wanted: readonly WantedDependency[]): Drift[] {
  return wanted.flatMap(({ name, version }): Drift[] => {
    const field = FIELDS.find((key) => pkg[key]?.[name] !== undefined);
    const have = field ? ((pkg[field] as Record<string, string>)[name] as string) : null;
    return have === version ? [] : [{ name, have, want: version, field: field ?? 'devDependencies' }];
  });
}

/**
 * A copy of `pkg` with each drifted package at its wanted version, in the field
 * it was found in. A field that gained a package is sorted by name, as pnpm
 * writes it.
 */
export function applyDevDependencies(pkg: PackageJson, drift: readonly Drift[]): PackageJson {
  const out = { ...pkg };
  for (const field of new Set(drift.map((entry) => entry.field))) {
    const entries = { ...out[field] };
    let added = false;
    for (const entry of drift.filter((other) => other.field === field)) {
      added ||= entry.have === null;
      entries[entry.name] = entry.want;
    }
    out[field] = added
      ? Object.fromEntries(
          Object.keys(entries)
            .toSorted()
            .map((name) => [name, entries[name] as string]),
        )
      : entries;
  }
  return out;
}

/** One line for a drifted package. */
export const describeDevDependencyDrift = ({ name, have, want }: Omit<Drift, 'field'>): string =>
  `${name} ${have === null ? 'is missing' : `is ${have}`}; the shared version is ${want}`;
