import type { LlmRequest } from '../domain/llm.mts';
import type { FileSystem } from '../ports/file-system.mts';
import type { LlmProposer } from '../ports/llm-proposer.mts';
export type CacheOptions = {
    readonly fs: FileSystem;
    readonly directory: string;
};
/** The cache key of a request to a provider and model. */
export declare const cacheKey: (proposer: LlmProposer, request: LlmRequest) => string;
export declare const cachedProposer: (proposer: LlmProposer, options: CacheOptions) => LlmProposer;
