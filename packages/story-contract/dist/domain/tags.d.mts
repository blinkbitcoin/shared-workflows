import type { NoShot } from './shots.mts';
import type { Story } from './story.mts';
/** What upstream knows about a story beyond its text: its screenshots, or why it has none. */
export type StoryAnnotations = {
    readonly shots: readonly string[];
    readonly noShot: NoShot | null;
};
/** The Gherkin tags of a story, in a fixed order, so a story's file only changes with it. */
/** What tags are made of; a Story and a manifest entry both have it. */
export type Taggable = Pick<Story, 'id' | 'area' | 'group' | 'metadata'>;
export declare const storyTags: (story: Taggable, annotations: StoryAnnotations) => string[];
