/** A ref that names a release line, taken apart. */
export interface ReleaseLine {
    prefix: string;
    major: number;
    minor: number;
    suffix: string;
}
/** As much of a node of a flake.lock as the pins read. */
export interface FlakeNode {
    inputs?: Record<string, string | string[]>;
    locked?: {
        type?: string;
        owner?: string;
        repo?: string;
        rev?: string;
        lastModified?: number;
    };
    original?: {
        ref?: string;
    };
}
/** As much of a flake.lock as the pins read. */
export interface FlakeLock {
    root?: string;
    nodes?: Record<string, FlakeNode>;
}
interface FlakeInput {
    source: 'flake';
    file: string;
    kind: 'dev';
    name: string;
}
/** An input with no dates to read, and why. */
export interface SkippedFlakePin extends FlakeInput {
    skip: string;
}
/** A github input, with what its lock holds. */
export interface LockedFlakePin extends FlakeInput {
    skip?: undefined;
    repository: string;
    ref: string | undefined;
    rev: string;
    lockedDate: Date;
    version: {
        text: string;
    };
}
export type FlakePin = SkippedFlakePin | LockedFlakePin;
/** How the verdict reaches GitHub and what it measures against. */
export interface FlakeOptions {
    get: (url: string, what: string) => Promise<unknown>;
    /** Milliseconds since the epoch. */
    now: number;
    limitDays: number;
    cooldownDays: number;
}
export interface FlakeVerdict {
    pinnedDate: Date;
    pinnedText: string;
    age: number;
    newest: {
        version: {
            text: string;
        };
        date: Date;
    } | null;
    stale: boolean;
}
/** A ref that names a release line, as `{ prefix, major, minor, suffix }`, or null. */
export declare function releaseLine(ref: string | null | undefined): ReleaseLine | null;
/**
 * The root inputs of a flake.lock as pins: name, repository, ref, the locked
 * commit and its date. `version.text` is the ref, or the short commit for an
 * input without one, which is what a dependencyAge exception's `version` names.
 */
export declare function flakePins(lock: FlakeLock, file: string): FlakePin[];
/**
 * The verdict on one flake input: `{ pinnedDate, pinnedText, age, newest, stale }`,
 * `newest` being `{ version: { text }, date }` or null, as the program prints them.
 */
export declare function flakeVerdict(pin: Pick<LockedFlakePin, 'repository' | 'ref' | 'rev' | 'lockedDate'>, { get, now, limitDays, cooldownDays }: FlakeOptions): Promise<FlakeVerdict>;
export {};
