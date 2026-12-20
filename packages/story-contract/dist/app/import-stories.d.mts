import type { ShotPlan } from '../domain/shots.mts';
import { type ImportSummary } from '../domain/stories.mts';
import { type TreeDiff } from '../domain/tree.mts';
import type { FileSystem } from '../ports/file-system.mts';
import type { StorySource } from '../ports/story-source.mts';
import { type PlanDeps } from './import-plan.mts';
export type ImportDeps = PlanDeps & {
    readonly source: StorySource;
    readonly fs: FileSystem;
};
export type ImportOptions = {
    /** Absolute path of the directory the stories are imported into. */
    readonly outputDir: string;
    /** The ref to import; null takes `defaultRef`, or under `check` the commit source.json pins. */
    readonly ref: string | null;
    readonly defaultRef: string;
    /** Re-derive everything and fail on any difference instead of writing. */
    readonly check: boolean;
    /** Skip, rather than fail, when the source cannot be reached. */
    readonly skipUnavailable: boolean;
    readonly shotsLimitBytes: number;
};
export type ImportSkipped = {
    readonly kind: 'skipped';
    readonly reason: string;
};
export type ImportDone = {
    readonly kind: 'written' | 'checked';
    readonly source: string;
    readonly ref: string;
    readonly sha: string;
    readonly summary: ImportSummary;
    readonly shots: ShotPlan;
    readonly diff: TreeDiff;
    /** Under check, where `defaultRef` points now when that is not the pinned commit. */
    readonly newer: string | null;
};
export type ImportResult = ImportSkipped | ImportDone;
export declare const importStories: (deps: ImportDeps, options: ImportOptions) => Promise<ImportResult>;
