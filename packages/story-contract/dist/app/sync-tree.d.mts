import { type OutputFile, type TreeDiff } from '../domain/tree.mts';
import type { FileSystem } from '../ports/file-system.mts';
export type SyncOptions = {
    /** Absolute path of the directory the files belong in. */
    readonly directory: string;
    /** The files there this operation writes and may delete; nothing else is touched. */
    readonly owns: (path: string) => boolean;
    /** Fail on any difference instead of writing. */
    readonly check: boolean;
    /** What re-creates the files, for the drift message (`story-contract compile`). */
    readonly remedy: string;
};
/**
 * Makes the owned files of a directory exactly the planned ones: writes what differs and
 * deletes what is no longer planned, or under `check` fails listing the differences.
 */
export declare const syncTree: (fs: FileSystem, planned: readonly OutputFile[], options: SyncOptions) => Promise<TreeDiff>;
