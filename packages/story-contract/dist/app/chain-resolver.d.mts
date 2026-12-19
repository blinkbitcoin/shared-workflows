import type { StepResolver } from '../ports/step-resolver.mts';
/**
 * The resolvers in order: a reviewed override first, then the step library, then (from a
 * later phase, behind a flag) the LLM resolver. The first plan wins, and a stale override
 * stops the chain (the scenario needs review); with neither, the first resolver's pending
 * steps are the answer.
 */
export type ResolverChain = {
    readonly override: StepResolver;
    readonly library: StepResolver;
    /** Reserved for the LLM resolver (phase 6); compiling never sets it. */
    readonly llm?: StepResolver;
};
export declare const chainResolver: ({ override, library, llm }: ResolverChain) => StepResolver;
