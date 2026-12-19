import type { LlmProposer } from '../ports/llm-proposer.mts';
import type { StepResolver } from '../ports/step-resolver.mts';
import type { StringCatalog } from '../ports/string-catalog.mts';
export type LlmResolverDeps = {
    /** The provider, behind the answer cache and the ceiling. */
    readonly proposer: LlmProposer;
    readonly context: string;
    readonly catalog: StringCatalog;
};
export declare const SCENARIO_OUTPUT_TOKENS = 8000;
/**
 * Scenarios are resolved all at once, so requests are queued: one at a time, which keeps a
 * provider's rate limits and lets the ceiling see every request before the next.
 */
export declare const llmStepResolver: (deps: LlmResolverDeps) => StepResolver;
