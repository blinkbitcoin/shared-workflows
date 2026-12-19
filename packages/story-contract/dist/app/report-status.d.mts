import { type ScenarioOutcome, type StatusReport } from '../domain/report.mts';
import type { Orphan } from '../domain/review.mts';
import type { TreeDiff } from '../domain/tree.mts';
import type { FileSystem } from '../ports/file-system.mts';
import type { Reporter } from '../ports/reporter.mts';
export type ReportDeps = {
    readonly fs: FileSystem;
    readonly reporters: readonly Reporter[];
};
export type ReportOptions = {
    /** Absolute path of the reports directory; only the reporters' own files are touched. */
    readonly directory: string;
    /** Fail when the reports on disk differ; write nothing. */
    readonly check: boolean;
    /** Reviewed entries for no scenario, listed in the reports. */
    readonly orphans: readonly Orphan[];
};
export type ReportResult = {
    readonly report: StatusReport;
    readonly diff: TreeDiff;
};
/** One report model, rendered by every reporter (status.json, status.md, pending-steps.md). */
export declare const reportStatus: (deps: ReportDeps, outcomes: readonly ScenarioOutcome[], options: ReportOptions) => Promise<ReportResult>;
