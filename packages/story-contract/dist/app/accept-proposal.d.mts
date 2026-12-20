import type { FileSystem } from '../ports/file-system.mts';
export type AcceptDirs = {
    readonly steps: string;
    readonly overrides: string;
    /** The namespace overlay file, or null for a consumer without namespaces. */
    readonly namespaces: string | null;
};
/** Moves the proposal (and a step module's test), or merges an overlay file; answers where. */
export declare const acceptProposal: (fs: FileSystem, dirs: AcceptDirs, file: string) => Promise<string[]>;
