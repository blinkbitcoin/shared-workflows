export declare const DEFAULT_MODEL = "gpt-5";
/**
 * The assistant's text for one system+user turn. Throws on any API failure.
 *
 * `max_completion_tokens` is OpenAI's own name, which its reasoning models
 * require; most compatible endpoints only know the older `max_tokens`, and
 * reject or ignore the new one. The base URL decides which is sent, and
 * `extraParams` can swap it: `{"max_tokens": null, "max_completion_tokens": 4000}`.
 * Any other default an endpoint rejects is dropped the same way, with null.
 */
export declare function complete({ system, user, model, maxTokens, effort, extraParams, fetchImpl, }: {
    effort: any;
    extraParams?: {} | undefined;
    fetchImpl?: typeof fetch | undefined;
    maxTokens?: number | undefined;
    model: any;
    system: any;
    user: any;
}): Promise<string>;
