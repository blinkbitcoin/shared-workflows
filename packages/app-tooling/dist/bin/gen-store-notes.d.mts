#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { rewriteNotes } from '../lib/store-notes-rewrite.mjs';
/** Store caps, in characters -- which is how both stores count. */
export declare const STORE_LIMITS: {
    testflight: number;
    play: number;
    appstore: number;
};
/** Must stay byte-identical to STORE_NOTES_SUFFIX in the consumer's fastlane/lanes/shared.rb. */
export declare const TRUNCATION_SUFFIX = " [+more on GitHub]";
/**
 * The system prompt for the optional LLM pass: this package's, which holds
 * everything the generator depends on (the locales, the limits, the JSON
 * answer it validates), then the app's own addendum, when it keeps one at
 * APP_PROMPT_FILE in its repository, for its product and tone.
 */
export declare const DEFAULT_PROMPT_FILE: string;
export declare const APP_PROMPT_FILE = "store-notes.prompt.md";
/**
 * Everything a store must never see: markdown links and emphasis, bare urls,
 * PR references, commit hashes, ticket keys and bracket tags. Kept separate
 * from `cleanText` because a hand-written `## Store notes` override has to pass
 * through exactly the same filter without being reflowed into one sentence.
 */
export declare function stripRepoReferences(raw: any): string;
/**
 * Strips every trace of the repository from a changelog line and reflows it
 * into one sentence a person can read on a store page.
 */
export declare function cleanText(raw: any): string;
/**
 * A hand-written `## Store notes` override, made safe for a store while its
 * line structure is left alone: headings lose their `#`, markdown bullets
 * become plain ones, and everything `stripRepoReferences` catches is gone.
 */
export declare function cleanSection(section: any): string;
/**
 * `text` cut to `limit` characters at a word boundary, with a pointer to the
 * full changelog. Mirrors `store_notes` in fastlane/lanes/shared.rb: a word
 * boundary is only honoured when it keeps more than half the window, the
 * suffix is dropped when the limit cannot hold it, and the result is never
 * longer than `limit`.
 */
export declare function limitText(text: any, limit: any): string;
/** Release-please markdown body -> items. Unknown `###` sections become Other. */
export declare function parseBody(markdown: any): {
    group: string;
    text: string;
}[];
/** Conventional commit subjects -> items. */
export declare function parseCommits(subjects: any): {
    group: any;
    text: string;
}[];
/** `git log --format=%s RANGE` for the repository at `cwd`, defaulting to "since the last tag". */
export declare function commitSubjects(range: any, cwd?: string): string[];
export declare function extractStoreSection(markdown: any): string;
/** Grouped bullets, in plain text. Empty input gets one honest line. */
export declare function renderNotes(items: any): string;
/**
 * The compact, complete list -- including the work that never reaches the
 * user-facing groups. Deliberately denser than the prose it follows: it has to
 * survive Google Play's 500 characters alongside it.
 */
export declare function renderChangelog(items: any): string;
/** A prompt file's text, or '' when the file is not there. */
export declare function loadPrompt(file?: string): string;
/**
 * The whole system prompt: the package's, then the app's addendum after a
 * blank line. An app without one gets the package's alone; either part may be
 * empty, and the LLM pass declines only when both are.
 */
export declare function composePrompt(base: any, addendum: any): string;
/** Locale directories under fastlane/metadata/ios (`review_information` is not one). */
export declare function discoverLocales(dir?: string): string[];
/** `{locale: {testflight, play, appstore}}` from one text per locale. */
export declare function toStoreNotes(textByLocale: any): {};
/**
 * The whole pipeline: items in, one text per locale out. `rewrite` is the LLM
 * pass; it returns null whenever it cannot be trusted, and this falls back to
 * the deterministic prose without saying anything else about it.
 */
export declare function buildNotes({ items, locales, verbatim, includeChangelog, provider, model, effort, extraParams, prompt, fetchImpl, rewrite, }: {
    effort: any;
    extraParams: any;
    fetchImpl: any;
    includeChangelog?: boolean | undefined;
    items: any;
    locales: any;
    model: any;
    prompt: any;
    provider: any;
    rewrite?: typeof rewriteNotes | undefined;
    verbatim?: string | undefined;
}): Promise<{
    [k: string]: any;
}>;
export declare function parseArgs(argv: any): {
    fromBody: string;
    fromCommits: boolean;
    range: string;
    tag: string;
    pr: string;
    preview: boolean;
    locales: never[];
    out: string;
    includeChangelog: boolean;
    bodySection: boolean;
    fastlaneDirectory: string;
};
/**
 * `options` with its source settled. `--preview` is the laptop preview `make
 * gen-store-notes` runs: with no source flag it takes `$TAG`, then `$PR`, the
 * variables make passes through from its command line, and otherwise the
 * commits since the last tag. Only `--preview` reads them: they are common
 * names, and a CI step that happens to carry one must not change its source.
 * A release or pull request body always means `--body-section`, as the recipe
 * this replaced did, so a reviewed `## Store notes` section is what shows.
 */
export declare function resolveSource(options: any, env?: NodeJS.ProcessEnv): any;
/**
 * The body of release `tag` or pull request `pr` in the repository at `cwd`,
 * read with the GitHub CLI through `exec` (execFileSync's shape). A missing
 * CLI, a tag or pull request that is not there, and an empty body each fail
 * with the reason: previewing an empty body would look like a release with
 * nothing in it.
 */
export declare function fetchBody({ tag, pr }: {
    pr: any;
    tag: any;
}, { cwd, exec }?: {
    cwd?: string | undefined;
    exec?: typeof execFileSync | undefined;
}): string;
/**
 * The locales to emit notes for, most specific source first:
 *
 *   1. `--locales a,b`
 *   2. `$STORE_NOTES_LOCALES` — what the reusable `build-prepare` workflow exports for
 *      its `store-notes-locales` input. Reading it here is what makes that input do
 *      something; it was plumbed through and silently ignored.
 *   3. the locale directories under `cwd`'s fastlane/metadata/ios (or
 *      `options.fastlaneDirectory`'s metadata/ios, for an app whose Fastfile
 *      lives elsewhere: the `fastlane-directory` workflow input), which are
 *      the ones the lanes then look up in store-notes.json.
 *
 * A caller that sets `store-notes-locales` must therefore use the *metadata* locale
 * names (`en-US`, not `en`): a key the lanes do not look up sends every locale
 * back to the single-locale fallback and throws the LLM pass away.
 */
export declare function resolveLocales(options: any, env?: NodeJS.ProcessEnv, cwd?: string): any;
/**
 * Command-line entry; returns the exit code. Any failure is one line on stderr
 * and exit 1. `rewrite` is the LLM pass, injectable like `buildNotes`'s, and
 * `exec` runs `gh` for --tag and --pr (execFileSync's shape).
 */
export declare function main(argv?: string[], { cwd, env, write, error, rewrite, exec, }?: {
    cwd?: string | undefined;
    env?: NodeJS.ProcessEnv | undefined;
    error?: ((...data: any[]) => void) | undefined;
    exec?: typeof execFileSync | undefined;
    rewrite?: typeof rewriteNotes | undefined;
    write?: ((text: any) => boolean) | undefined;
}): Promise<0 | 1>;
