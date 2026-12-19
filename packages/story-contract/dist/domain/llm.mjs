/*
 * What the LLM-assisted proposer asks a model and gets back, whichever provider answers: a
 * subscription CLI (Claude Code, Codex, …) or the pay-per-token API. Plus the prices a
 * pay-per-token ceiling is checked against, and how a reply is read when a CLI cannot
 * guarantee JSON.
 */
/** The order `--provider auto` tries the subscription CLIs in, unless the config gives one. */
export const DEFAULT_PROVIDER_ORDER = ['claude', 'codex', 'agy', 'gemini', 'kimi', 'grok'];
export const NO_USAGE = {
    inputTokens: 0,
    cacheWriteTokens: 0,
    cacheReadTokens: 0,
    outputTokens: 0,
};
const MEDIA_TYPES = {
    webp: 'image/webp',
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    gif: 'image/gif',
};
/** The media type of an image file by its extension, or null for anything else. */
export const imageMediaType = (path) => MEDIA_TYPES[path.slice(path.lastIndexOf('.') + 1).toLowerCase()] ?? null;
/** First-party API list prices (cache writes at the 5-minute rate). */
export const PRICES = {
    'claude-opus-5-5': { input: 4, cacheWrite: 5, cacheRead: 0.2, output: 20 },
};
/** A model the table does not know (a fallback, say) is priced as a dear one, never as free. */
const UNKNOWN_PRICE = { input: 10, cacheWrite: 12.5, cacheRead: 0.25, output: 50 };
export const priceOf = (model) => PRICES[model] ?? UNKNOWN_PRICE;
/** What a request with this usage costs on the API, in US dollars. */
export const costOf = (model, usage) => {
    const price = priceOf(model);
    const tokens = usage.inputTokens * price.input +
        usage.cacheWriteTokens * price.cacheWrite +
        usage.cacheReadTokens * price.cacheRead +
        usage.outputTokens * price.output;
    return tokens / 1_000_000;
};
/**
 * A rough token count for providers with no counting endpoint (the subscription CLIs): about
 * four characters a token, and a flat allowance per image. Estimates only.
 */
export const IMAGE_TOKENS = 1_600;
export const estimateTokens = (request) => Math.ceil((request.context.length + request.prompt.length) / 4) +
    request.images.length * IMAGE_TOKENS;
const FENCED = /```(?:json)?\s*([\s\S]*?)```/;
const tryJson = (text) => {
    try {
        return JSON.parse(text);
    }
    catch {
        return undefined;
    }
};
/**
 * JSON from a reply that may wrap it: the whole text, else a fenced block, else the span from
 * the first `{` to the last `}`. Undefined when none parses. For CLIs that cannot be held to
 * a schema; the caller still checks the shape.
 */
export const parseJsonLoosely = (text) => {
    const fenced = FENCED.exec(text)?.[1];
    const braced = text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1);
    for (const candidate of [text.trim(), fenced, braced]) {
        if (!candidate)
            continue;
        const value = tryJson(candidate);
        if (value !== undefined)
            return value;
    }
    return undefined;
};
