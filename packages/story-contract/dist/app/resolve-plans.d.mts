import { type Classification, type ScenarioFacts } from '../domain/classify.mts';
import type { ExecutionPlan } from '../domain/ir.mts';
import type { Variant } from '../domain/namespaces.mts';
import { type NoShotRule } from '../domain/no-shot-rules.mts';
import type { ScenarioOutcome } from '../domain/outcome.mts';
import type { StepResolver } from '../ports/step-resolver.mts';
import type { SluggedScenario, StoryScenarios } from './read-stories.mts';
export type ResolveDeps = {
    /**
     * Why a scenario breaks the consumer's rules for stories, or null (`background.mts`, and
     * `classify.mts` for a scenario nothing classifies).
     */
    readonly invalid: (scenario: SluggedScenario, classification: Classification) => string | null;
    readonly resolver: StepResolver;
    /** The platform flows run on, for `platform:` requirements. */
    readonly platform: string;
    /** The backends and credentials the setup has (`contract.available`). */
    readonly available?: ReadonlySet<string>;
    readonly noShotRules: readonly NoShotRule[];
    /** The namespaces of a scenario (`classify.mts`); always none for a consumer without. */
    readonly classify: (facts: ScenarioFacts) => Classification;
    /** What a variant in a namespace needs and starts in (`namespaces.mts`). */
    readonly variant: (namespace: string | null) => Variant;
};
/** What a namespace rule or reviewer reads a scenario by. */
export declare const factsOf: (story: StoryScenarios, scenario: SluggedScenario) => ScenarioFacts;
/** Every variant of every scenario, in order: a scenario's variants in its namespaces' order. */
export declare const resolvePlans: (deps: ResolveDeps, stories: readonly StoryScenarios[]) => Promise<ScenarioOutcome[]>;
/** The plans of the variants that have one, in order. */
export declare const plansOf: (outcomes: readonly ScenarioOutcome[]) => ExecutionPlan[];
