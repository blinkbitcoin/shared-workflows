import type { FeatureParser } from '../ports/feature-parser.mts';
import type { FileSystem } from '../ports/file-system.mts';
export type VerifyDeps = {
    readonly fs: FileSystem;
    readonly features: FeatureParser;
};
export type VerifyResult = {
    readonly stories: number;
    readonly scenarios: number;
    readonly files: number;
};
/**
 * Checks the imported tree against its own index.json, with no network: every feature parses
 * and carries the tags and scenarios the index lists, nothing is missing or stray, and every
 * copied shot the index names is there. It cannot tell whether upstream has moved on; the
 * import's --check does that.
 */
export declare const verifyStories: (deps: VerifyDeps, outputDir: string) => Promise<VerifyResult>;
