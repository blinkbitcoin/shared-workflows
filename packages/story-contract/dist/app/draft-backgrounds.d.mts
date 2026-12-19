import { type BackgroundConfig } from '../domain/background.mts';
import { type DraftResult } from '../domain/background-draft.mts';
import type { NamespaceConfig } from '../domain/namespaces.mts';
import type { ScenarioOutcome } from '../domain/outcome.mts';
import type { FeatureParser } from '../ports/feature-parser.mts';
import type { FileSystem } from '../ports/file-system.mts';
import type { StoryParser } from '../ports/story-parser.mts';
import type { StorySource } from '../ports/story-source.mts';
import type { StoryScenarios } from './read-stories.mts';
export type DraftDeps = {
    readonly source: StorySource;
    readonly parser: StoryParser;
    readonly features: FeatureParser;
    readonly fs: FileSystem;
    /** Resolves stories as compile does: the classifier and resolver chain of the contract. */
    readonly resolve: (stories: readonly StoryScenarios[]) => Promise<ScenarioOutcome[]>;
};
export type DraftRequest = {
    readonly stories: readonly StoryScenarios[];
    readonly outcomes: readonly ScenarioOutcome[];
    readonly background: BackgroundConfig;
    readonly namespaces: NamespaceConfig | null;
    /** The commit the stories were imported from: what the area files are drafted against. */
    readonly sha: string;
    /** Where the drafted area files go, under their names in the source. */
    readonly out: string;
};
export declare const draftBackgrounds: (deps: DraftDeps, request: DraftRequest) => Promise<DraftResult>;
