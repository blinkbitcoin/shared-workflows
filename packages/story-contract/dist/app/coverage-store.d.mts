import type { FileMaps, SessionRecord } from '../domain/coverage.mts';
import type { FileSystem } from '../ports/file-system.mts';
export declare const coverageStore: (fs: FileSystem, directory: string) => {
    /** Deletes everything kept: a run collects afresh. */
    clear: () => Promise<void>;
    saveMaps: (hash: string, maps: FileMaps) => Promise<void>;
    saveSession: (record: SessionRecord) => Promise<void>;
    /** Every file's maps by hash, and every session, as the service wrote them. */
    load: () => Promise<{
        maps: Map<string, FileMaps>;
        sessions: SessionRecord[];
    }>;
};
export type CoverageStore = ReturnType<typeof coverageStore>;
