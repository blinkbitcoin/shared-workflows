import { type Classification, type NamespaceOverlay, type ScenarioFacts } from '../domain/classify.mts';
import type { NamespaceConfig } from '../domain/namespaces.mts';
import type { Orphan } from '../domain/review.mts';
import type { AppMap } from '../ports/app-map.mts';
import type { FileSystem } from '../ports/file-system.mts';
import type { StoryScenarios } from './read-stories.mts';
/** The overlay file, or an empty overlay when there is none yet. */
export declare const readOverlay: (fs: FileSystem, config: NamespaceConfig) => Promise<NamespaceOverlay>;
export declare const scenarioKeys: (stories: readonly StoryScenarios[]) => Set<string>;
export type NamespaceSetup = {
    readonly fs: FileSystem;
    readonly config: NamespaceConfig | null;
    readonly appMap: AppMap;
};
export type NamespaceClassifier = {
    /** How resolvePlans classifies each scenario; always none for a consumer without namespaces. */
    readonly classify: (facts: ScenarioFacts) => Classification;
    /** Overlay entries for no scenario, listed for review rather than failing. */
    readonly orphans: readonly Orphan[];
};
export declare const namespaceClassifier: ({ fs, config, appMap }: NamespaceSetup, stories: readonly StoryScenarios[]) => Promise<NamespaceClassifier>;
