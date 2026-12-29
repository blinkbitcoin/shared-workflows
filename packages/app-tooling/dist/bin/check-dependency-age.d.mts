#!/usr/bin/env node
import { type DependencyAgeException } from '../lib/config.mts';
import { type FlakePin } from '../lib/flake-age.mts';
import { nameMatches, type Prerelease } from '../lib/runtime-prereleases.mts';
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
    tools?: Record<string, {
        version: string;
        release?: ReleaseSource;
    }>;
    mise?: {
        tool: string;
        version?: string;
        release?: ReleaseSource;
    }[];
    shell?: {
        name: string;
        value: string;
        release?: ReleaseSource;
    }[];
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
export type Pin = RegistryPin | (FlakePin & {
    spec?: undefined;
    registryName?: undefined;
    prerelease?: undefined;
});
/** A pin of an npm package with an exact version. */
export type NpmPin = RegistryPin & {
    registryName: string;
    version: Version;
};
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
    newest: {
        version: {
            text: string;
        };
        date: Date;
    } | null;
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
    limits: Record<Kind, {
        days: number;
        cooldown: number;
    }>;
    patchCooldownDays: number;
    registry: string;
}
/** The arguments and the exceptions the configuration file holds. */
export type CheckOptions = Options & {
    rules: DependencyAgeException[];
};
/** What this needs of an answer to `fetch`. */
export interface FetchResponse {
    ok: boolean;
    status: number;
    json(): Promise<unknown>;
}
/** What this needs of `fetch`. */
export type Fetch = (url: string, init: {
    headers: Record<string, string>;
}) => Promise<FetchResponse>;
export declare function parseVersion(text: string): Version | null;
/** Semantic version precedence: negative when `a` comes first, 0 when equal, positive after. */
export declare function compareVersions(a: Version, b: Version): number;
/**
 * Whether a release counts as newer than the pin. `prerelease` is the
 * release's own flag: its version's prerelease part, or GitHub's mark.
 */
export declare function countsAsNewer(candidate: Version, prerelease: boolean, pinned: Version): boolean;
/**
 * The verdict on one pin: its age in whole days, the newest release that
 * counts as newer (or null), and whether the pin is stale.
 */
export declare function assess({ pinned, pinnedDate, releases, now, limitDays, cooldownDays, patchCooldownDays, }: {
    pinned: Version;
    pinnedDate: Date;
    releases: Release[];
    now: number;
    limitDays: number;
    cooldownDays: number;
    patchCooldownDays: number;
}): {
    age: number;
    newest: Release | null;
    stale: boolean;
};
/**
 * One dependency of a package.json: the package it resolves to (an `npm:`
 * alias names another), and its exact version, or `skip` saying why it has none.
 */
export declare function parsePin(name: string, spec: string): Pick<RegistryPin, 'name' | 'version' | 'skip'> & {
    registryName: string;
};
/**
 * The pins of one package.json, each with its kind (runtime or dev) and any
 * exception: `allDev` counts every one as dev, `devOnly` reads devDependencies alone.
 */
export declare function packagePins(manifest: PackageManifest, file: string, { allDev, devOnly }?: {
    allDev?: boolean;
    devOnly?: boolean;
}): Pin[];
/**
 * A line (`3.3`, `26`) as a version every release of it precedes: the parts it
 * leaves open are infinite, so 3.3.14 is not newer than `3.3` and 3.4.0 is.
 * Null when `text` is not a line.
 */
export declare function parseLine(text: string | number): Version | null;
/**
 * The pins of a versions.json, read against GitHub releases: each `tools`
 * entry, each `mise` entry with a version of its own (one with `tool` takes
 * the tools entry's), and each `shell` entry with a `release`.
 */
export declare function toolPins(table: VersionsTable, file: string): Pin[];
/** The command line, as the files to read, the limits and the registry. Throws on a usage error. */
export declare function parseOptions(argv: string[], cwd: string): Options;
/** Every pin the options name, in the order the files were given, then versions.json, then flake.lock. */
export declare function collectPins(options: Pick<Options, 'files'> & Partial<Pick<Options, 'versionsJson' | 'flakeLock' | 'allDev' | 'devOnly'>>): Pin[];
/** The pin's publish date and every release of its package, from the npm registry's `time` field. */
export declare function npmReleases(pin: Pick<NpmPin, 'registryName' | 'version'>, registry: string, fetchImpl: Fetch): Promise<Releases>;
export declare function githubReleases(pin: Pick<GithubPin, 'repository' | 'version' | 'tagPrefix' | 'tagSeparator' | 'nameIncludes'>, token: string | undefined, fetchImpl: Fetch): Promise<Releases>;
export { nameMatches };
/**
 * The first rule for `pin`: one whose name matches the pin's (or, for an
 * alias, the package it names) and whose version, when given, is the pin's.
 */
export declare function ruleFor(pin: {
    name: string;
    registryName?: string | undefined;
    version?: {
        text: string;
    } | undefined;
}, rules: DependencyAgeException[]): DependencyAgeException | undefined;
/**
 * The verdict on one pin: skipped, ok, stale, or held (stale, by a rule that
 * has not lapsed); a runtime prerelease that is not stale (a range has no
 * age) is `prerelease` with no rule for it and `allowed` with one.
 */
export declare function checkPin(pin: Pin, options: CheckOptions, { fetch: fetchImpl, token, now }: {
    fetch: Fetch;
    token?: string | undefined;
    now: number;
}): Promise<Result>;
/** The pin's name as a reader looks for it: an alias with the package it names, a tool or flake input with its repository. */
export declare function label(pin: Pick<Pin, 'source' | 'name' | 'file' | 'registryName'> & {
    repository?: string | undefined;
}): string;
/** The line printed for a result, or null for a pin within its limit. */
export declare function formatResult(result: Result): string | null;
/**
 * A note for each rule that is not doing its job: past its `until` day, holding
 * no pin at all, or matching pins none of which is stale.
 */
export declare function ruleNotes(rules: DependencyAgeException[], results: Pick<Result, 'rule' | 'status'>[], now: number): string[];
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
    stdout?: {
        write(text: string): unknown;
    };
    stderr?: {
        write(text: string): unknown;
    };
}
export declare function main(argv: string[], { cwd, env, fetch: fetchImpl, now, stdout, stderr, }?: DependencyAgeIo): Promise<number>;
