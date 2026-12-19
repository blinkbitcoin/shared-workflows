import { type FlowScope } from '../domain/flows.mts';
import { type ManifestEntry } from '../domain/manifest.mts';
import type { Scenario } from '../domain/story.mts';
import type { FeatureParser } from '../ports/feature-parser.mts';
import type { FileSystem } from '../ports/file-system.mts';
export type SluggedScenario = Scenario & {
    readonly slug: string;
};
/** An imported story: its index entry, Feature line, tags and scenarios, steps included. */
export type StoryScenarios = {
    readonly entry: ManifestEntry;
    /** The Feature line, `As a …, I want …, so that …`. */
    readonly feature: string;
    readonly tags: readonly string[];
    readonly scenarios: readonly SluggedScenario[];
};
export type ReadDeps = {
    readonly fs: FileSystem;
    readonly features: FeatureParser;
};
/** Every imported story, in index.json's order, read from the directory the import wrote. */
export declare const readStories: (deps: ReadDeps, directory: string) => Promise<StoryScenarios[]>;
export type StoryFilter = {
    readonly area: string | null;
    readonly id: string | null;
};
export type Selection = {
    readonly stories: readonly StoryScenarios[];
    readonly scope: FlowScope;
};
/** The stories an `--area` or `--id` names, and the part of the flows directory they own. */
export declare const selectStories: (stories: readonly StoryScenarios[], filter: StoryFilter) => Selection;
