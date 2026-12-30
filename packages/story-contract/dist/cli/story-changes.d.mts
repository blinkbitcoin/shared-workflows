import type { FileChange } from '../domain/affected.mts';
import type { Runtime } from './runtime.mts';
/** The changes, or null when git cannot say: no repository, or not the commit. */
export declare const changesSince: (runtime: Runtime, commit: string) => Promise<FileChange[] | null>;
