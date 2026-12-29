/**
 * The shared dev dependencies, as `{ pins, when, expoInstall, allowBuilds }`:
 * `pins` maps a package to its exact version, `when` and `expoInstall` map a
 * package to the condition an app must meet to take it (`{ stack?, profile? }`,
 * profile checks when unset), and `allowBuilds` names the packages in their
 * tree whose build scripts pnpm must be allowed to run (lib/sync-workspace.mjs).
 */
export declare function readDevDependencies(file?: import("node:url").URL): {
    pins: any;
    when: any;
    expoInstall: any;
    allowBuilds: string[];
};
/**
 * Whether a condition holds for an app, given as `{ stack, profiles }`: the
 * stack it is (expo or bare) and the set of contract profiles it runs.
 */
export declare const applies: (condition: any, { stack, profiles }: {
    profiles: any;
    stack: any;
}) => any;
/** The pinned packages an app takes, as `[{ name, version }]`. */
export declare function wantedDevDependencies(devDependencies: any, app: any): {
    name: string;
    version: unknown;
}[];
/** The packages tied to the Expo SDK an app takes: none for a bare app. */
export declare function wantedExpoPackages(devDependencies: any, app: any): string[];
/**
 * Each wanted package the app has at another version or not at all, as
 * `{ name, have, want, field }`: `have` is null when it is missing, and `field`
 * is where it is, devDependencies when nowhere. The versions are compared as
 * written, so `^2.6.9` is not 2.6.9: an app takes the exact version.
 */
export declare function devDependencyDrift(pkg: any, wanted: any): any;
/**
 * A copy of `pkg` with each drifted package at its wanted version, in the field
 * it was found in. A field that gained a package is sorted by name, as pnpm
 * writes it.
 */
export declare function applyDevDependencies(pkg: any, drift: any): any;
/** One line for a drifted package. */
export declare const describeDevDependencyDrift: ({ name, have, want }: {
    have: any;
    name: any;
    want: any;
}) => string;
