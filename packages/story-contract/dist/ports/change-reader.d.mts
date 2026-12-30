import type { ChangeKind, FileChange } from '../domain/affected.mts';
/** Says what kind of change a file had: to its texts alone, to nothing that runs, or to code. */
export interface ChangeReader {
    read(change: FileChange): ChangeKind;
}
