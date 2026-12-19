import { type ShotImage } from '../domain/llm.mts';
import type { ProposalBatch } from '../domain/proposal-batches.mts';
export type SourceText = {
    readonly name: string;
    readonly text: string;
};
export type ContextSources = {
    /** The DSL's documentation and types, read from the library itself, so they stay in sync. */
    readonly reference: readonly SourceText[];
    /** The consumer's modules its step library imports helpers from (routes, app strings). */
    readonly helpers: readonly SourceText[];
    /** The step library as it is, as examples to follow. */
    readonly library: readonly SourceText[];
    /** The app's UI strings, the only text a step may look for on screen. */
    readonly strings: readonly string[];
    /** The app map as `AppMap.describe` renders it: the screens `navigateTo` reaches. */
    readonly appMap: string;
    /** The fixtures and their parameters, as `describeFixtures` renders them; empty for none. */
    readonly fixtures: string;
};
/** Longer strings are prose (articles, quizzes), not labels a step looks for. */
export declare const MAX_STRING_LENGTH = 120;
/** The shared context of every request of a run. */
export declare const renderContext: (sources: ContextSources) => string;
/** A story of the batch: its feature file as imported, and the screenshots it has on disk. */
export type BatchStory = {
    readonly id: string;
    readonly feature: string;
    readonly shots: readonly string[];
};
export type BatchPrompt = {
    readonly batch: ProposalBatch;
    readonly stories: readonly BatchStory[];
    readonly images: readonly ShotImage[];
    /** Whether the provider takes images; without, the prompt says so. */
    readonly withImages: boolean;
};
export declare const renderBatchPrompt: ({ batch, stories, images, withImages }: BatchPrompt) => string;
/** The images of the stories, first shot of each, at most `max`, of a known image type. */
export declare const batchImages: (stories: readonly BatchStory[], directory: string, max: number) => ShotImage[];
