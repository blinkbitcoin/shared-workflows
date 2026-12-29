#!/usr/bin/env node
import { nameMatches } from '../lib/runtime-prereleases.mts';
/** A semantic version as `{ text, core: [major, minor, patch], pre: [identifiers] }`, or null. */
export declare function parseVersion(text: any): {
    text: any;
    core: number[];
    pre: string[];
} | null;
/** Semantic version precedence: negative when `a` comes first, 0 when equal, positive after. */
export declare function compareVersions(a: any, b: any): number;
/**
 * Whether a release counts as newer than the pin. `prerelease` is the
 * release's own flag: its version's prerelease part, or GitHub's mark.
 */
export declare function countsAsNewer(candidate: any, prerelease: any, pinned: any): boolean;
/**
 * The verdict on one pin: its age in whole days, the newest release that
 * counts as newer (or null), and whether the pin is stale.
 */
export declare function assess({ pinned, pinnedDate, releases, now, limitDays, cooldownDays, patchCooldownDays }: {
    cooldownDays: any;
    limitDays: any;
    now: any;
    patchCooldownDays: any;
    pinned: any;
    pinnedDate: any;
    releases: any;
}): {
    age: number;
    newest: any;
    stale: boolean;
};
/**
 * One dependency of a package.json: the package it resolves to (an `npm:`
 * alias names another), and its exact version, or `skip` saying why it has none.
 */
export declare function parsePin(name: any, spec: any): {
    name: any;
    registryName: any;
    skip: string;
    version?: undefined;
} | {
    skip?: undefined;
    name: any;
    registryName: any;
    version: {
        text: any;
        core: number[];
        pre: string[];
    };
};
/**
 * The pins of one package.json, each with its kind (runtime or dev) and any
 * exception: `allDev` counts every one as dev, `devOnly` reads devDependencies alone.
 */
export declare function packagePins(manifest: any, file: any, { allDev, devOnly }?: {
    allDev?: boolean | undefined;
    devOnly?: boolean | undefined;
}): ({
    name: any;
    registryName: any;
    skip: string;
    version?: undefined;
    source: string;
    file: any;
    kind: string;
    spec: unknown;
    prerelease: {
        version: any;
        range: any;
    } | null;
} | {
    skip?: undefined;
    name: any;
    registryName: any;
    version: {
        text: any;
        core: number[];
        pre: string[];
    };
    source: string;
    file: any;
    kind: string;
    spec: unknown;
    prerelease: {
        version: any;
        range: any;
    } | null;
})[];
/**
 * A line (`3.3`, `26`) as a version every release of it precedes: the parts it
 * leaves open are infinite, so 3.3.14 is not newer than `3.3` and 3.4.0 is.
 * Null when `text` is not a line.
 */
export declare function parseLine(text: any): {
    text: string;
    core: number[];
    pre: never[];
    line: number[];
} | null;
/**
 * The pins of a versions.json, read against GitHub releases: each `tools`
 * entry, each `mise` entry with a version of its own (one with `tool` takes
 * the tools entry's), and each `shell` entry with a `release`.
 */
export declare function toolPins(table: any, file: any): ({
    skip?: undefined;
    name: any;
    registryName: any;
    version: {
        text: any;
        core: number[];
        pre: string[];
    };
    source: string;
    file: any;
    kind: string;
} | {
    source: string;
    file: any;
    kind: string;
    name: any;
    skip: string;
} | {
    source: string;
    file: any;
    kind: string;
    name: any;
    version: {
        text: any;
        core: number[];
        pre: string[];
    };
    repository: any;
    tagPrefix: any;
    tagSeparator: any;
    nameIncludes: any;
})[];
/** The command line, as the files to read, the limits and the registry. Throws on a usage error. */
export declare function parseOptions(argv: any, cwd: any): {
    files: any;
    flakeLock: string | undefined;
    configRoot: string;
    versionsJson: string | undefined;
    allDev: string | boolean | (string | boolean)[] | undefined;
    devOnly: string | boolean | (string | boolean)[] | undefined;
    limits: {
        dev: {
            days: number;
            cooldown: number;
        };
        runtime: {
            days: number;
            cooldown: number;
        };
    };
    patchCooldownDays: number;
    registry: any;
};
/** Every pin the options name, in the order the files were given, then versions.json, then flake.lock. */
export declare function collectPins(options: any): any;
/** The pin's publish date and every release of its package, from the npm registry's `time` field. */
export declare function npmReleases(pin: any, registry: any, fetchImpl: any): Promise<{
    pinnedDate: Date;
    releases: {
        version: {
            text: any;
            core: number[];
            pre: string[];
        };
        date: Date;
        prerelease: boolean;
    }[];
}>;
/**
 * The pin's release date and the repository's latest 100 releases, drafts and
 * tags without the tool's prefix left out, and so are releases whose name lacks
 * the pin's `nameIncludes`. A pin older than those 100 is read by its own tag.
 */
export declare function githubReleases(pin: any, token: any, fetchImpl: any): Promise<{
    pinnedDate: Date;
    releases: {
        version: {
            text: any;
            core: number[];
            pre: string[];
        };
        date: Date;
        prerelease: any;
        name: any;
    }[];
}>;
export { nameMatches };
/**
 * The first rule for `pin`: one whose name matches the pin's (or, for an
 * alias, the package it names) and whose version, when given, is the pin's.
 */
export declare function ruleFor(pin: any, rules: any): any;
/**
 * The verdict on one pin: skipped, ok, stale, or held (stale, by a rule that
 * has not lapsed); a runtime prerelease that is not stale (a range has no
 * age) is `prerelease` with no rule for it and `allowed` with one.
 */
export declare function checkPin(pin: any, options: any, { fetch: fetchImpl, token, now }: {
    fetch: any;
    now: any;
    token: any;
}): Promise<{
    pin: any;
    status: string;
    rule: any;
} | {
    pin: any;
    status: string;
} | {
    pinnedDate: Date;
    pinnedText: any;
    age: number;
    newest: {
        version: {
            text: any;
        };
        date: Date;
    };
    stale: boolean;
    pin: any;
    status: string;
    rule: any;
    limitDays: any;
} | {
    pinnedDate: any;
    pinnedText: string;
    age: number;
    newest: {
        version: {
            text: string;
        };
        date: Date | null;
    } | null;
    stale: boolean;
    pin: any;
    status: string;
    rule: any;
    limitDays: any;
} | {
    age: number;
    newest: any;
    stale: boolean;
    pin: any;
    status: string;
    rule: any;
    pinnedDate: Date;
    limitDays: any;
}>;
/** The pin's name as a reader looks for it: an alias with the package it names, a tool or flake input with its repository. */
export declare function label(pin: any): any;
/** The line printed for a result, or null for a pin within its limit. */
export declare function formatResult(result: any): string | null;
/**
 * A note for each rule that is not doing its job: past its `until` day, holding
 * no pin at all, or matching pins none of which is stale.
 */
export declare function ruleNotes(rules: any, results: any, now: any): string[];
/**
 * The whole program, returning its exit code. The clock, fetch, the
 * environment and both output streams arrive through the second argument, so
 * the tests run every path in-process and never reach the network.
 */
export declare function main(argv: any, { cwd, env, fetch: fetchImpl, now, stdout, stderr, }?: {
    cwd?: string | undefined;
    env?: NodeJS.ProcessEnv | undefined;
    fetch?: typeof fetch | undefined;
    now?: number | undefined;
    stderr?: (NodeJS.WriteStream & {
        fd: 2;
    }) | undefined;
    stdout?: (NodeJS.WriteStream & {
        fd: 1;
    }) | undefined;
}): Promise<0 | 1 | 2>;
