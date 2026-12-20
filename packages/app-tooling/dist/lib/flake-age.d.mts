/** A ref that names a release line, as `{ prefix, major, minor, suffix }`, or null. */
export declare function releaseLine(ref: any): {
    prefix: string;
    major: number;
    minor: number;
    suffix: string;
} | null;
/**
 * The root inputs of a flake.lock as pins: name, repository, ref, the locked
 * commit and its date. `version.text` is the ref, or the short commit for an
 * input without one, which is what a dependencyAge exception's `version` names.
 */
export declare function flakePins(lock: any, file: any): ({
    source: string;
    file: any;
    kind: string;
    name: string;
    skip: string;
} | {
    source: string;
    file: any;
    kind: string;
    name: string;
    repository: string;
    ref: any;
    rev: any;
    lockedDate: Date;
    version: {
        text: any;
    };
})[];
/**
 * The verdict on one flake input: `{ pinnedDate, pinnedText, age, newest, stale }`,
 * `newest` being `{ version: { text }, date }` or null, as the program prints them.
 */
export declare function flakeVerdict(pin: any, { get, now, limitDays, cooldownDays }: {
    cooldownDays: any;
    get: any;
    limitDays: any;
    now: any;
}): Promise<{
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
}>;
