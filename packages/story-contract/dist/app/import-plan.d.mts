import { type ManifestEntry } from '../domain/manifest.mts';
import { type ShotPlan } from '../domain/shots.mts';
import type { SourceSnapshot } from '../domain/source.mts';
import type { OutputFile } from '../domain/tree.mts';
import type { FeatureParser } from '../ports/feature-parser.mts';
import type { StoryParser } from '../ports/story-parser.mts';
import type { StoryWriter } from '../ports/story-writer.mts';
export type PlanDeps = {
    readonly parser: StoryParser;
    readonly writer: StoryWriter;
    readonly features: FeatureParser;
};
export type PlanSettings = {
    readonly ref: string;
    readonly shotsLimitBytes: number;
};
/** Every file an import writes, and what they hold. */
export type ImportPlan = {
    readonly files: readonly OutputFile[];
    readonly entries: readonly ManifestEntry[];
    readonly shots: ShotPlan;
};
export declare const planImport: (deps: PlanDeps, snapshot: SourceSnapshot, settings: PlanSettings) => ImportPlan;
