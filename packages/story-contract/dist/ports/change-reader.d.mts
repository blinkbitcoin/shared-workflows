import type { ChangedFile, ChangeKind } from '../domain/affected.mts';
/** Says what kind of change a file had, there before and after it. */
export type ChangeReader = {
    read(change: ChangedFile): ChangeKind;
};
