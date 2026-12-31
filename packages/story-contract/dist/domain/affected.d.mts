/** A file that changed, by its path from the app's root; null where there is no such file. */
export type FileChange = {
    readonly path: string;
    readonly before: string | null;
    readonly after: string | null;
};
export type ChangeKind = 
/** Nothing that runs is different: comments, types, layout. */
{
    readonly kind: 'nothing';
}
/** Texts alone, each as it was and as it is, without what the app fills in. */
 | {
    readonly kind: 'texts';
    readonly phrases: readonly string[];
}
/** Only what a call of one of its functions does. */
 | {
    readonly kind: 'functions';
}
/** What it does as it loads, or it is no code. */
 | {
    readonly kind: 'code';
};
/** What a story is known by here: its test, and the texts it finds things on screen by. */
export type KnownStory = {
    readonly name: string;
    readonly test: string;
    readonly texts: readonly string[];
};
/** The files each story ran, by story, as the last full run recorded them. */
export type FilesRun = Readonly<Record<string, readonly string[]>>;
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
type KindOf = (change: FileChange) => ChangeKind;
/** The stories these changes can affect, with those nothing is recorded of. */
export declare const affectedStories: (changes: readonly FileChange[], known: Known, kindOf: KindOf) => Affected;
export {};
