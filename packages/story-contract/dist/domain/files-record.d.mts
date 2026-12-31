import type { FilesRun } from './affected.mts';
export type FilesRecord = {
    readonly commit: string;
    readonly run: FilesRun;
};
/** Each file is written once and the stories name it by its place: they share most of them. */
export declare const recordJson: ({ commit, run }: FilesRecord) => string;
/** The record, or null when the text is none this version writes: then nothing is known. */
export declare const parseRecord: (raw: string) => FilesRecord | null;
