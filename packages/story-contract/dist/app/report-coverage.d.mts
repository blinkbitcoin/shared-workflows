import type { CoverageConfig } from '../domain/coverage-config.mts';
import { type CoverageReport } from '../domain/coverage-gaps.mts';
import type { CoverageReporter, GapRenderer } from '../ports/coverage-reporter.mts';
import type { FileSystem } from '../ports/file-system.mts';
import type { Logger } from '../ports/logger.mts';
import type { CoverageStore } from './coverage-store.mts';
export type ReportCoverageDeps = {
    readonly fs: FileSystem;
    readonly store: CoverageStore;
    readonly reporter: CoverageReporter;
    readonly renderGaps: GapRenderer;
    readonly logger: Logger;
};
export type ReportCoverageInput = {
    /** The coverage section, paths absolute. */
    readonly coverage: CoverageConfig;
    /** Where e2e-gaps.md goes: the consumer's reports directory. */
    readonly reports: string;
    /** Each variant's result in its latest run, by variant name (`run-history.mts`). */
    readonly results?: ReadonlyMap<string, 'green' | 'red'>;
};
/**
 * The variant a story's coverage is for: its flow stem (`<namespace>/<area>/<id>--<slug>`, or
 * `<area>/<id>--<slug>`) without the area, as a run names it.
 */
export declare const variantOfStory: (story: string) => string;
export declare const GAPS_FILE = "e2e-gaps.md";
export declare const STORIES_FILE = "stories.json";
export declare const reportCoverage: (deps: ReportCoverageDeps, { coverage, reports, results }: ReportCoverageInput) => Promise<CoverageReport>;
