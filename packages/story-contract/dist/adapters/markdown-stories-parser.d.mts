import type { SourceFile } from '../domain/source.mts';
import type { AreaDocument } from '../domain/story.mts';
import type { StoryParser } from '../ports/story-parser.mts';
export declare const parseArea: (file: SourceFile) => AreaDocument;
export declare const markdownStoriesParser: () => StoryParser;
