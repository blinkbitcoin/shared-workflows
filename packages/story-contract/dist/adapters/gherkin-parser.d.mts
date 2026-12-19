import { type ParsedFeature } from '../domain/story.mts';
import type { FeatureParser } from '../ports/feature-parser.mts';
/** Cucumber's own Gherkin parser: a file it reads is a file every Cucumber tool reads. */
export declare const parseFeature: (path: string, text: string) => ParsedFeature;
export declare const gherkinParser: () => FeatureParser;
