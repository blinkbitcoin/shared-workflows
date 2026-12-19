import type { PlanFixture } from './ir.mts';
import { type Requirement, type RequirementKind } from './requirements.mts';
/** Where an unclassified scenario's flow goes; no namespace may take the name. */
export declare const UNCLASSIFIED = "unclassified";
/** A rule: when every field it has matches, the scenario is in its namespaces. First wins. */
export type NamespaceRule = {
    /** Named in the reports as what classified a scenario. */
    readonly name: string;
    /** The namespaces the scenario runs in, in the config's order. */
    readonly namespaces: readonly string[];
    /** Matches any step whose effective keyword is Given. */
    readonly given: RegExp | null;
    /** Matches the Feature line (`As a non-custodial user, I want …`). */
    readonly feature: RegExp | null;
    readonly scenario: RegExp | null;
    /** Matches any tag of the story or the scenario, with its `@`. */
    readonly tag: RegExp | null;
    readonly area: string | null;
};
export type NamespaceConfig = {
    /** The tag a flow carries its namespace in: `account` → `account:custodial`. */
    readonly tag: string;
    /** Each namespace and what it means, in order; the meaning is the classifier's guide. */
    readonly values: ReadonlyMap<string, string>;
    /** What every variant in a namespace needs, such as a non-custodial wallet's credentials. */
    readonly requires: ReadonlyMap<string, readonly RequirementKind[]>;
    readonly rules: readonly NamespaceRule[];
    /** Whether a scenario nothing classifies is invalid, rather than one variant unclassified. */
    readonly required: boolean;
    /** The reviewed overlay (JSON), relative to the config module. */
    readonly overrides: string;
    /**
     * The fixture a variant starts in, and the parameter it is told its namespace in: by
     * default named after the tag, with `namespace` (`account { namespace: custodial }`).
     */
    readonly fixture: {
        readonly name: string;
        readonly param: string;
    };
};
/** Why the value is no set of the declared namespaces (a name, or a list of them), or null. */
export declare const namespaceSetProblem: (values: ReadonlyMap<string, string>, raw: unknown) => string | null;
/** The namespaces a checked set names, each once, in the config's order. */
export declare const namespaceSet: (values: ReadonlyMap<string, string>, raw: unknown) => string[];
export declare const parseNamespaceConfig: (raw: unknown) => NamespaceConfig | null;
/** One namespace a scenario runs in: what it needs there, and the fixture that sets it up. */
export type Variant = {
    readonly namespace: string | null;
    readonly requirements: readonly Requirement[];
    readonly fixture: PlanFixture;
};
/**
 * What a variant in the namespace brings: the config's requirements for it and a fixture
 * request in it. None for a consumer without namespaces, or for an unclassified scenario.
 */
export declare const variantOf: (config: NamespaceConfig | null) => (namespace: string | null) => Variant;
