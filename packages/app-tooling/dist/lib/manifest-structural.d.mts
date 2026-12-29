import { execFileSync } from 'node:child_process';
/** Keys whose changes are dependency bookkeeping, never structure. */
export declare const DEPENDENCY_KEYS: string[];
/** A package.json as parsed. */
export type Manifest = Record<string, unknown>;
/**
 * True when two manifests differ in anything but dependency ranges and the
 * version. A missing side (the manifest was added or deleted) is always
 * structural.
 */
export declare function isStructuralManifestChange(before: object | null | undefined, after: object | null | undefined): boolean;
/** The manifests among `files` whose change from `readAt(file)` to `readNow(file)` is structural. */
export declare function structuralManifests(files: string[], readAt: (file: string) => object | null | undefined, readNow: (file: string) => object | null | undefined): string[];
/**
 * The manifest `file` as git has it at `ref`, run in `cwd`; undefined when it did not exist there.
 */
export declare function readAtRef(ref: string, file: string, { cwd, env, exec }?: {
    cwd?: string;
    env?: NodeJS.ProcessEnv;
    exec?: typeof execFileSync;
}): Manifest | undefined;
/** The manifest at the path `file`; undefined when it is deleted or no longer valid JSON. */
export declare function readWorkingCopy(file: string): Manifest | undefined;
