/** A screenshot sent with a request, by its path on disk. */
export type ShotImage = {
    readonly path: string;
    readonly mediaType: string;
};
/**
 * One request. `context` is the large part every request of a run shares (the DSL, the step
 * library, the app's strings), so it goes first, where a provider can cache it; `prompt` is
 * the batch itself.
 */
export type LlmRequest = {
    readonly context: string;
    readonly prompt: string;
    readonly images: readonly ShotImage[];
    /** The JSON schema the answer must meet. */
    readonly schema: Readonly<Record<string, unknown>>;
    readonly maxOutputTokens: number;
};
export type LlmUsage = {
    readonly inputTokens: number;
    readonly cacheWriteTokens: number;
    readonly cacheReadTokens: number;
    readonly outputTokens: number;
};
export type LlmAnswer = {
    /** The answer as parsed JSON; checking its shape is the caller's job. */
    readonly output: unknown;
    /** What the request used, when the provider says. */
    readonly usage: LlmUsage | null;
    readonly model: string;
};
/** The order `--provider auto` tries the subscription CLIs in, unless the config gives one. */
export declare const DEFAULT_PROVIDER_ORDER: readonly ['claude', 'codex', 'agy', 'gemini', 'kimi', 'grok'];
/** A subscription has no per-token price; the API bills every token. */
export type Billing = 'subscription' | 'pay-per-token';
export declare const NO_USAGE: LlmUsage;
/** The media type of an image file by its extension, or null for anything else. */
export declare const imageMediaType: (path: string) => string | null;
/** US dollars per million tokens. */
export type Price = {
    readonly input: number;
    readonly cacheWrite: number;
    readonly cacheRead: number;
    readonly output: number;
};
/** First-party API list prices (cache writes at the 5-minute rate). */
export declare const PRICES: Readonly<Record<string, Price>>;
export declare const priceOf: (model: string) => Price;
/** What a request with this usage costs on the API, in US dollars. */
export declare const costOf: (model: string, usage: LlmUsage) => number;
/**
 * A rough token count for providers with no counting endpoint (the subscription CLIs): about
 * four characters a token, and a flat allowance per image. Estimates only.
 */
export declare const IMAGE_TOKENS = 1600;
export declare const estimateTokens: (request: Pick<LlmRequest, 'context' | 'prompt' | 'images'>) => number;
/**
 * JSON from a reply that may wrap it: the whole text, else a fenced block, else the span from
 * the first `{` to the last `}`. Undefined when none parses. For CLIs that cannot be held to
 * a schema; the caller still checks the shape.
 */
export declare const parseJsonLoosely: (text: string) => unknown;
