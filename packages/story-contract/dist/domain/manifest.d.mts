import type { NoShot } from './shots.mts';
import { type ParsedFeature, type Story, type StoryGroup, type StoryMetadata } from './story.mts';
import type { StoryAnnotations } from './tags.mts';
export type ManifestEntry = {
    readonly id: string;
    readonly area: string;
    readonly group: StoryGroup | null;
    readonly title: string;
    readonly file: string;
    readonly metadata: StoryMetadata;
    /** The story's own tags, those its Feature carries upstream, after the import's own. */
    readonly tags: readonly string[];
    readonly scenarios: readonly {
        readonly name: string;
        readonly hash: string;
    }[];
    readonly hash: string;
    readonly shots: readonly string[];
    readonly noShot: NoShot | null;
    /** Reserved for the design export a story is checked against (Figma/SVG); null for now. */
    readonly design: null;
};
export type ManifestInput = {
    readonly story: Story;
    readonly feature: ParsedFeature;
    readonly annotations: StoryAnnotations;
    readonly shotLink: (name: string) => string;
    /** The story's own Feature tags. */
    readonly tags: readonly string[];
};
export declare const manifestEntry: ({ story, feature, annotations, shotLink, tags, }: ManifestInput) => ManifestEntry;
/** JSON as every generated file writes it: two-space indent and a final newline. */
export declare const renderJson: (value: unknown) => string;
export declare const renderManifest: (entries: readonly ManifestEntry[]) => string;
/** The entries of an index.json; only its shape is checked, its content is verify's job. */
export declare const parseManifest: (text: string) => readonly ManifestEntry[];
