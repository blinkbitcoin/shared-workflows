import { type Effort, type ExtraParams, type FetchLike } from './llm-request.mts';
/** One change of a release, under the group the notes list it in. */
export interface NoteItem {
    group: string;
    text: string;
}
/** What rewriteNotes is asked for. */
export interface RewriteOptions {
    items: NoteItem[];
    prompt?: string | undefined;
    locales: string[];
    provider: string;
    model?: string | undefined;
    effort?: Effort | undefined;
    extraParams?: ExtraParams | undefined;
    fetchImpl?: FetchLike | undefined;
}
/** A model's answer, checked: the notes by locale, or why they cannot be shipped. */
export type Validation = {
    notes: Record<string, string>;
    error?: undefined;
} | {
    error: string;
    notes?: undefined;
};
/** The tightest limit the text must fit before per-store cuts are applied. */
export declare const TESTFLIGHT_LIMIT = 4000;
/**
 * The prompt template with its placeholders filled in. An unknown placeholder
 * throws: a typo in the template would otherwise reach the model as literal
 * braces and pass every check.
 */
export declare function renderPrompt(template: string, values: Record<string, string | number>): string;
/**
 * Enough output tokens for every requested locale to reach the TestFlight cap.
 * A fixed budget truncates the JSON mid-object once a release asks for more
 * than a couple of locales, and a truncated response is a silent fallback.
 * Thinking tokens count against the same budget on both APIs, so an effort
 * that thinks gets its allowance on top; without it the thinking can spend the
 * whole budget and leave no text.
 */
export declare function maxTokensFor(locales: string[], effort?: Effort): number;
/** `{locale: text}` when every requested locale validates, otherwise null. */
export declare function validate(raw: string, locales: string[]): Validation;
/**
 * Rewritten notes per locale, or null when the rewrite cannot be trusted.
 * `provider` is `anthropic`, `openai`, or anything else (meaning: don't).
 * `effort` and `extraParams` are passed to the adapter as they are
 * (llm.mts parses both from the environment).
 * `prompt` is the whole system prompt as a template: the package's
 * store-notes.prompt.md, then the app's store-notes.prompt.md when it has one.
 */
export declare function rewriteNotes({ items, prompt, locales, provider, model, effort, extraParams, fetchImpl, }: RewriteOptions): Promise<Record<string, string> | null>;
