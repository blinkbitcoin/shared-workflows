export declare const DEFAULT_MODEL = "claude-sonnet-5";
/**
 * The assistant's text for one system+user turn. Throws on any API failure,
 * and on a refusal: a declined request has no answer to validate.
 *
 * `effort` is this family's word (low|medium|high|max) and maps one to one
 * onto `output_config.effort`; `none` sends neither field. Thinking is asked for as adaptive rather than
 * left out: on some current models an absent `thinking` means none at all,
 * and effort only buys depth when the model is allowed to think.
 * `extraParams` is merged into the body last, for a switch this adapter does
 * not know by name; a null value removes that field (see llm-request.mjs).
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
