import type { ManifestEntry } from './manifest.mts';
import type { Story } from './story.mts';
export declare const assertUniqueIds: (stories: readonly Story[]) => void;
export type ImportSummary = {
    readonly stories: number;
    readonly scenarios: number;
    readonly multiScenario: number;
    readonly areas: Readonly<Record<string, number>>;
};
export declare const summarize: (entries: readonly ManifestEntry[]) => ImportSummary;
