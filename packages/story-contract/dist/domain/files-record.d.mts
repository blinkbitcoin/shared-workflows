import type { FilesRun } from './affected.mts';
export type FilesRecord = {
    readonly commit: string;
    readonly run: FilesRun;
    /** By story, the texts it found things on screen by. */
    readonly texts: Readonly<Record<string, readonly string[]>>;
};
export declare const recordJson: ({ commit, run, texts }: FilesRecord) => string;
/** The record, or null when the text is none this version writes: then nothing is known. */
export declare const parseRecord: (raw: string) => FilesRecord | null;
