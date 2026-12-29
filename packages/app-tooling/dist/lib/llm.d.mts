import type { CompleteOptions, Effort, ExtraParams } from './llm-request.mts';
export type { CompleteOptions, Effort, ExtraParams, FetchLike } from './llm-request.mts';
/** A provider name that has an adapter. */
export type Provider = 'anthropic' | 'openai';
/** What each provider's module exports. */
export interface Adapter {
    DEFAULT_MODEL: string;
    complete(options: CompleteOptions): Promise<string>;
}
export declare const KEY_ENV: Record<Provider, string>;
export declare const EFFORTS: readonly Effort[];
/**
 * An effort setting, `max` when unset; `none` is for a model with no reasoning
 * switch. Anything else throws: a typo must not quietly buy a shallower answer
 * than the one asked for.
 */
export declare const parseEffort: (value: string | undefined, source: string) => Effort;
/**
 * Vendor-specific request fields (Qwen's `enable_thinking`, OpenRouter's
 * `reasoning`, Kimi's `thinking`), as a JSON object merged into the top of the
 * request body; a key set to null removes that field from the request (an
 * endpoint that rejects `response_format`, say). Empty means none. The value is never echoed into an error: it is an arbitrary
 * string from the environment, and an error message ends up in a CI log.
 */
export declare const parseExtraParams: (value: string | undefined, source: string) => ExtraParams;
/** The adapter for a provider name, or null when the name is not one. */
export declare const adapterFor: (provider: string) => Adapter | null;
