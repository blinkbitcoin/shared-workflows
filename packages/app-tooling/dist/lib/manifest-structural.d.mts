import { execFileSync } from 'node:child_process';
/** Keys whose changes are dependency bookkeeping, never structure. */
export declare const DEPENDENCY_KEYS: string[];
/**
 * True when two manifests differ in anything but dependency ranges and the
 * version. A missing side (the manifest was added or deleted) is always
 * structural.
 */
export declare function isStructuralManifestChange(before: any, after: any): boolean;
/** The manifests among `files` whose change from `readAt(file)` to `readNow(file)` is structural. */
export declare function structuralManifests(files: any, readAt: any, readNow: any): any;
/**
 * The manifest `file` as git has it at `ref`, run in `cwd`; undefined when it did not exist there.
 * The options are typed here because TypeScript 7.1 leaves an option without a
 * default out of the declaration it writes for a JavaScript function.
 *
 * @param {any} ref
 * @param {any} file
 * @param {{ cwd?: any, env?: any, exec?: typeof execFileSync }} [options]
 */
export declare function readAtRef(ref: any, file: any, { cwd, env, exec }?: {
    cwd?: any;
    env?: any;
    exec?: typeof execFileSync;
}): any;
/** The manifest at the path `file`; undefined when it is deleted or no longer valid JSON. */
export declare function readWorkingCopy(file: any): any;
