import type { DependencyField } from './pin.mts';
/** What the sync reads of an app's package.json; every other key passes through. */
export interface PackageJson {
    name?: string;
    version?: string;
    packageManager?: string;
    bin?: string | Record<string, string>;
    scripts?: Record<string, string>;
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
    workspaces?: string[] | {
        packages?: string[];
        [key: string]: unknown;
    };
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
/**
 * The shared dev dependencies, as `{ pins, when, expoInstall, allowBuilds }`:
 * `pins` maps a package to its exact version, `when` and `expoInstall` map a
 * package to the condition an app must meet to take it (`{ stack?, profile? }`,
 * profile checks when unset), and `allowBuilds` names the packages in their
 * tree whose build scripts pnpm must be allowed to run (lib/sync-workspace.mts).
 */
export declare function readDevDependencies(file?: string | URL): DevDependencies;
/**
 * Whether a condition holds for an app, given as `{ stack, profiles }`: the
 * stack it is (expo or bare) and the set of contract profiles it runs.
 */
export declare const applies: (condition: Condition, { stack, profiles }: App) => boolean;
/** The pinned packages an app takes, as `[{ name, version }]`. */
export declare function wantedDevDependencies(devDependencies: DevDependencies, app: App): WantedDependency[];
/** The packages tied to the Expo SDK an app takes: none for a bare app. */
export declare function wantedExpoPackages(devDependencies: DevDependencies, app: App): string[];
/**
 * Each wanted package the app has at another version or not at all, as
 * `{ name, have, want, field }`: `have` is null when it is missing, and `field`
 * is where it is, devDependencies when nowhere. The versions are compared as
 * written, so `^2.6.9` is not 2.6.9: an app takes the exact version.
 */
export declare function devDependencyDrift(pkg: PackageJson, wanted: readonly WantedDependency[]): Drift[];
/**
 * A copy of `pkg` with each drifted package at its wanted version, in the field
 * it was found in. A field that gained a package is sorted by name, as pnpm
 * writes it.
 */
export declare function applyDevDependencies(pkg: PackageJson, drift: readonly Drift[]): PackageJson;
/** One line for a drifted package. */
export declare const describeDevDependencyDrift: ({ name, have, want }: Omit<Drift, 'field'>) => string;
