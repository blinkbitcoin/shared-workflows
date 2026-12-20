import { type NamespaceConfig } from './namespaces.mts';
import type { Orphan, Stale } from './review.mts';
/** What a rule or a reviewer reads a scenario's namespaces from. */
export type ScenarioFacts = {
    /** `<story id>--<slug>`: the scenario's flow and override name. */
    readonly key: string;
    readonly hash: string;
    readonly area: string;
    /** The story's tags, then the scenario's own (its Rule's, its own and its Examples'). */
    readonly tags: readonly string[];
    /** The Feature line, `As a …, I want …, so that …`. */
    readonly feature: string;
    readonly scenario: string;
    /** The steps whose effective keyword is Given, as written. */
    readonly givens: readonly string[];
};
/**
 * A scenario's namespaces (one variant each) and what decided them (`overlay`,
 * `rule: <name>`, or null). Empty for a consumer without namespaces: one variant in none.
 * A stale overlay entry still gives its namespaces, so the variants are reported in them.
 */
export type Classification = {
    readonly namespaces: readonly string[];
    readonly by: string | null;
    readonly stale: Stale | null;
};
/** For a consumer without namespaces: every scenario one variant, in none. */
export declare const NO_NAMESPACE: Classification;
/** The namespace of each variant: null alone for a consumer without namespaces. */
export declare const variantNamespaces: (classification: Classification) => readonly (string | null)[];
export type OverlayEntry = {
    readonly namespaces: readonly string[];
    readonly hash: string;
    /** The reviewer's reason, kept for the next one. */
    readonly why: string;
};
/** The reviewed overlay: an entry per scenario key. */
export type NamespaceOverlay = ReadonlyMap<string, OverlayEntry>;
/** The overlay file's content; a missing file is an empty overlay. */
export declare const parseNamespaceOverlay: (config: NamespaceConfig, file: string, raw: unknown) => NamespaceOverlay;
/**
 * The scenario's namespaces: the overlay's, else the first matching rule's, else
 * unclassified. A stale overlay entry holds the scenario for review, unless a rule now puts
 * it in the same namespaces (a Background added to the story names them): the review it had
 * still holds, and the rule says so.
 */
export declare const classify: (config: NamespaceConfig, overlay: NamespaceOverlay) => (facts: ScenarioFacts) => Classification;
/**
 * Why the scenario is invalid under the consumer's namespace rules (`required`: nothing
 * classifies it), or null when it is not.
 */
export declare const namespaceProblem: (classification: Classification, config: NamespaceConfig | null) => string | null;
/** Overlay entries no scenario has, such as ones left by a renamed or removed scenario. */
export declare const overlayOrphans: (overlay: NamespaceOverlay, keys: ReadonlySet<string>) => Orphan[];
