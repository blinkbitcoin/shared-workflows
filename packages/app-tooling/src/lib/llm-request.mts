// The request and response rules both adapters share. They live apart from
// llm.mts because llm.mts imports the adapters, and the adapters need these.

/** How hard a model is asked to think; `none` sends no effort field at all. */
export type Effort = 'none' | 'low' | 'medium' | 'high' | 'max';

/** Request fields merged over an adapter's body; null removes the field. */
export type ExtraParams = Record<string, unknown>;

/** The part of `fetch` the adapters use, so a test can stand in for it. */
export type FetchLike = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

/** One system and user turn, as an adapter's `complete` takes it. */
export interface CompleteOptions {
  system: string;
  user: string;
  model?: string | undefined;
  maxTokens?: number | undefined;
  effort?: Effort | undefined;
  extraParams?: ExtraParams | undefined;
  fetchImpl?: FetchLike | undefined;
}

/**
 * Whether an effort asks the model to think. `none` is for a model with no
 * reasoning switch at all (most Llama, Mistral and Gemma models, gpt-4.1):
 * those answer HTTP 400 to any effort field, so none is sent.
 */
export const thinks = (effort: Effort | undefined): effort is Exclude<Effort, 'none'> =>
  Boolean(effort) && effort !== 'none';

/**
 * `body` with the extra parameters merged over its top level. A key set to
 * null removes that field instead, which is how an endpoint that rejects a
 * default field (`response_format`, or `max_tokens` where it wants
 * `max_completion_tokens`) is still reachable from configuration alone.
 */
export function mergeRequest(body: Record<string, unknown>, extraParams: ExtraParams = {}): Record<string, unknown> {
  const merged: Record<string, unknown> = { ...body, ...extraParams };
  for (const [key, value] of Object.entries(extraParams)) {
    if (value === null) delete merged[key];
  }
  return merged;
}

/**
 * The answer with one surrounding markdown code fence removed. A model with no
 * JSON mode (Anthropic has none, nor do many compatible endpoints) sometimes
 * fences its JSON; the fence is packaging, not a malformed answer.
 */
export function unfence(raw: string): string {
  const fenced = /^\s*```(?:json)?\s*\n([\s\S]*?)\n\s*```\s*$/.exec(raw);
  return fenced ? (fenced[1] as string) : raw;
}
