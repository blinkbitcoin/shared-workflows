import type { Story } from '../domain/story.mts';
import type { StoryWriter, WriteContext } from '../ports/story-writer.mts';
/** One Gherkin feature file per story; metadata goes in as tags, the prose as the description. */
export declare const renderFeature: (story: Story, context: WriteContext) => string;
export declare const featureFileWriter: () => StoryWriter;
