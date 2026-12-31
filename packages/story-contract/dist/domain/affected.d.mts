/** A file that changed, by its path from the app's root; null where there is none. */
export type FileChange = {
    readonly path: string;
    readonly before: string | null;
    readonly after: string | null;
};
/** One that is there before and after. */
export type ChangedFile = {
    readonly path: string;
    readonly before: string;
    readonly after: string;
};
/**
 * What changed in a file: nothing that runs (types, comments, layout), only what a call of one
 * of its functions does, or anything else (what it does as it loads, or it is no code).
 */
export type ChangeKind = 'nothing' | 'functions' | 'code';
/** By story, the files it ran a function of. */
export type FilesRun = Readonly<Record<string, readonly string[]>>;
export type KnownStory = {
    readonly name: string;
    readonly test: string;
};
export type Affected = {
    readonly kind: 'every';
    readonly why: string;
} | {
    readonly kind: 'some';
    readonly names: ReadonlySet<string>;
};
type Known = {
    readonly stories: readonly KnownStory[];
    readonly run: FilesRun;
    /** Globs of files no story reads; one that a story is recorded to run is read. */
    readonly ignore: readonly string[];
};
/** The stories these changes can affect, with those nothing is recorded of. */
export declare const affectedStories: (changes: readonly FileChange[], known: Known, kindOf: (change: ChangedFile) => ChangeKind) => Affected;
export {};
