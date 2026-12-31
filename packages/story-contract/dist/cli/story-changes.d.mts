import type { FileChange } from '../domain/affected.mts';
import type { Runtime } from './runtime.mts';
/** The changes, or null when they cannot all be told: no commit, a submodule, a folder's link. */
export declare const changesSince: (runtime: Runtime, commit: string) => Promise<FileChange[] | null>;
