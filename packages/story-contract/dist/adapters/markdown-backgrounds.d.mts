import { type DraftResult } from '../domain/background-draft.mts';
export type BackgroundsReport = DraftResult & {
    readonly repo: string;
    readonly sha: string;
    /** Where the drafted area files are, as the reader finds them. */
    readonly out: string;
};
export declare const markdownBackgrounds: (report: BackgroundsReport) => string;
