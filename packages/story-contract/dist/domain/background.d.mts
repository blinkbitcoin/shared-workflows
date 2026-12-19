import type { NamespaceConfig } from './namespaces.mts';
import type { Scenario } from './story.mts';
export type BackgroundConfig = {
    readonly required: boolean;
    readonly setsNamespace: boolean;
    /**
     * The Given a drafted Background sets each namespace with (`story-contract backgrounds`):
     * text the namespace's own `given` rule recognises, and the step library resolves.
     */
    readonly givens: ReadonlyMap<string, string>;
};
export declare const NO_BACKGROUND_RULES: BackgroundConfig;
/** The namespaces the first `given` rule a text matches puts a scenario in; none when none. */
export declare const givenNamespaces: (text: string, namespaces: NamespaceConfig) => readonly string[];
export declare const parseBackgroundConfig: (raw: unknown, namespaces: NamespaceConfig | null) => BackgroundConfig;
/** Why the scenario is invalid under the consumer's Background rules, or null when it is not. */
export declare const backgroundProblem: (scenario: Scenario, config: BackgroundConfig, namespaces: NamespaceConfig | null) => string | null;
