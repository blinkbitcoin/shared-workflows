/**
 * Whether an effort asks the model to think. `none` is for a model with no
 * reasoning switch at all (most Llama, Mistral and Gemma models, gpt-4.1):
 * those answer HTTP 400 to any effort field, so none is sent.
 */
export declare const thinks: (effort: any) => boolean;
/**
 * `body` with the extra parameters merged over its top level. A key set to
 * null removes that field instead, which is how an endpoint that rejects a
 * default field (`response_format`, or `max_tokens` where it wants
 * `max_completion_tokens`) is still reachable from configuration alone.
 */
export declare function mergeRequest(body: any, extraParams?: {}): any;
/**
 * The answer with one surrounding markdown code fence removed. A model with no
 * JSON mode (Anthropic has none, nor do many compatible endpoints) sometimes
 * fences its JSON; the fence is packaging, not a malformed answer.
 */
export declare function unfence(raw: any): any;
