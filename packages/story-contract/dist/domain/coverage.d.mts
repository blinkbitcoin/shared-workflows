export type Position = {
    readonly line: number;
    readonly column: number;
};
export type Range = {
    readonly start: Position;
    readonly end: Position;
};
export type FunctionEntry = {
    readonly name: string;
    readonly decl: Range;
    readonly loc: Range;
};
export type BranchEntry = {
    readonly type: string;
    readonly loc: Range;
    readonly locations: readonly Range[];
};
/** Where a file's statements, functions and branches are: the same for every launch. */
export type FileMaps = {
    readonly path: string;
    readonly statementMap: Readonly<Record<string, Range>>;
    readonly fnMap: Readonly<Record<string, FunctionEntry>>;
    readonly branchMap: Readonly<Record<string, BranchEntry>>;
};
/** How often each statement, function and branch path of a file ran. */
export type Counters = {
    readonly s: Readonly<Record<string, number>>;
    readonly f: Readonly<Record<string, number>>;
    readonly b: Readonly<Record<string, readonly number[]>>;
};
/** One file's coverage, as istanbul's FileCoverage data. */
export type FileCoverage = FileMaps & Counters & {
    readonly hash: string;
};
export type PostedFile = {
    readonly hash: string;
    readonly counters: Counters;
    /** Sent when the service asked for them. */
    readonly maps: FileMaps | null;
};
export type CoveragePost = {
    readonly session: string;
    readonly files: readonly PostedFile[];
};
/**
 * Where a flow is: its setup (the launch, then the fixtures and switches that bring the app
 * into the story's state, such as logging in through a developer screen), its steps (the
 * story itself), and its end, once the steps are done. Only what the steps run counts.
 */
export declare const PHASES: readonly ['setup', 'steps', 'end'];
export type Phase = (typeof PHASES)[number];
/** What the service keeps of a session: its story, its phase, and its counters by hash. */
export type SessionRecord = {
    readonly session: string;
    readonly story: string | null;
    /** `steps` once it sent during the story's steps; `setup` while it only sent before them. */
    readonly phase: Phase;
    /** When the service first heard from it, counted from 0: the order the sessions began in. */
    readonly seq: number;
    readonly files: Readonly<Record<string, Counters>>;
    /**
     * Its counters when its story's steps began, by hash: the story's starting state, which
     * its steps' own coverage is counted from. Null for a session that began after that.
     */
    readonly start: Readonly<Record<string, Counters>> | null;
};
export declare const token: (value: unknown, what: string) => string;
/** `{ session, files: { <hash>: { s, f, b, [path, statementMap, fnMap, branchMap] } } }`. */
export declare const parseCoveragePost: (body: unknown) => CoveragePost;
/** The counters of the same file, summed. */
export declare const sumCounters: (all: readonly Counters[]) => Counters;
/** What ran since `less` was counted: the counters less those, never below none. */
export declare const lessCounters: (from: Counters, less: Counters | undefined) => Counters;
/**
 * What a session's story's own steps ran: its counters less its starting state. A session
 * that never sent during the steps ran none of them; one that began after they began, all.
 */
export declare const stepsOf: (session: SessionRecord) => Readonly<Record<string, Counters>>;
/** Every count of a file's counters added up: how much of it ran, as one number. */
export declare const hitsOf: ({ s, f, b }: Counters) => number;
