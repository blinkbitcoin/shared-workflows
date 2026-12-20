import type { LlmRequest } from '../domain/llm.mts';
import type { ManifestEntry } from '../domain/manifest.mts';
import { type ProposalBatch } from '../domain/proposal-batches.mts';
import type { FileSystem } from '../ports/file-system.mts';
/** One batch as a request: its stories read from the imported tree, screenshots if taken. */
/** The most screenshots one batch sends, and the most a model may write back. */
export declare const MAX_IMAGES = 6;
export declare const MAX_OUTPUT_TOKENS = 32000;
export type RequestSetup = {
    readonly fs: FileSystem;
    /** The imported stories' directory: feature files and shots, relative to it. */
    readonly outputDir: string;
    readonly entries: ReadonlyMap<string, ManifestEntry>;
    readonly context: string;
    readonly withImages: boolean;
};
export declare const batchRequest: (setup: RequestSetup, batch: ProposalBatch) => Promise<LlmRequest>;
