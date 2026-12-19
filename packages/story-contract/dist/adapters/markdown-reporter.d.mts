import type { Reporter } from '../ports/reporter.mts';
export type MarkdownReporterOptions = {
    /** pending-steps.md lists only patterns seen at least this often; the rest are counted. */
    readonly minPatternCount?: number;
};
export declare const markdownReporter: ({ minPatternCount, }?: MarkdownReporterOptions) => Reporter;
