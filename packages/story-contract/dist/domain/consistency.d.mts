import type { ManifestEntry } from './manifest.mts';
import type { ParsedFeature } from './story.mts';
/**
 * The tags an entry's feature file must carry: the import's, derived as the import derives
 * them, then the story's own.
 */
export declare const entryTags: (entry: ManifestEntry) => string[];
export declare const featureProblems: (entry: ManifestEntry, feature: ParsedFeature) => string[];
/** Files the manifest needs that are missing, features it does not list, ids it lists twice. */
export declare const treeProblems: (entries: readonly ManifestEntry[], present: ReadonlySet<string>) => string[];
