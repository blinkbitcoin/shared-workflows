import type { ChangeKind, FileChange } from '../domain/affected.mts';
/** Says what kind of change a file had, there before and after it. */
export interface ChangeReader {
    /** `isTexts`: the file holds texts of the app's screens, as the app says. */
    read(change: FileChange, isTexts: boolean): ChangeKind;
}
