import type { TreeDiff } from '../domain/tree.mts';
import type { FileSystem } from '../ports/file-system.mts';
/** The files under the directory an operation owns (by default, the import's), with their bytes. */
export declare const readOwned: (fs: FileSystem, directory: string, owns?: (path: string) => boolean) => Promise<Map<string, Uint8Array>>;
export declare const applyDiff: (fs: FileSystem, directory: string, diff: TreeDiff) => Promise<void>;
