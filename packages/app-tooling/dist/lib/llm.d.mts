export declare const KEY_ENV: {
    anthropic: string;
    openai: string;
};
export declare const EFFORTS: string[];
/**
 * An effort setting, `max` when unset; `none` is for a model with no reasoning
 * switch. Anything else throws: a typo must not quietly buy a shallower answer
 * than the one asked for.
 */
export declare const parseEffort: (value: any, source: any) => any;
/**
 * Vendor-specific request fields (Qwen's `enable_thinking`, OpenRouter's
 * `reasoning`, Kimi's `thinking`), as a JSON object merged into the top of the
 * request body; a key set to null removes that field from the request (an
 * endpoint that rejects `response_format`, say). Empty means none. The value is never echoed into an error: it is an arbitrary
 * string from the environment, and an error message ends up in a CI log.
 */
export declare const parseExtraParams: (value: any, source: any) => any;
/** The adapter for a provider name, or null when the name is not one. */
export declare const adapterFor: (provider: any) => any;
