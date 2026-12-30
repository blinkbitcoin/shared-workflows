import type { ImportDeps } from '../app/import-stories.mts';
import type { StoryScenarios } from '../app/read-stories.mts';
import type { ResolveDeps } from '../app/resolve-plans.mts';
import type { VerifyDeps } from '../app/verify-stories.mts';
import type { ImportConfig } from '../domain/config.mts';
import type { ContractConfig } from '../domain/contract-config.mts';
import { type JestConfig } from '../domain/jest-config.mts';
import type { Orphan } from '../domain/review.mts';
import type { Emitter } from '../ports/emitter.mts';
import type { Reporter } from '../ports/reporter.mts';
import type { StepResolver } from '../ports/step-resolver.mts';
import type { Runtime } from './runtime.mts';
/** The one place adapters are chosen and wired to the ports. */
export declare const importDeps: (config: ImportConfig, runtime: Runtime) => ImportDeps;
export declare const verifyDeps: (runtime: Runtime) => VerifyDeps;
export type ResolveSetup = {
    readonly deps: ResolveDeps;
    /** Reviewed entries (overrides, overlay entries, the Jest lists') for none of `stories`. */
    readonly orphans: readonly Orphan[];
};
/**
 * The resolver chain for a contract: reviewed overrides, then the step library with the
 * app's strings and map, then the LLM resolver when one is given, which only runtime mode
 * with --llm does: compiling never calls one. Reviewed entries for no scenario of `stories`
 * are listed, never fatal.
 */
export declare const resolveDeps: (runtime: Runtime, contract: ContractConfig, { stories, llm }: {
    readonly stories: readonly StoryScenarios[];
    readonly llm?: StepResolver;
}) => Promise<ResolveSetup>;
/** The emitter of a contract's flows, which `run --runtime` uses alone. */
export declare const flowEmitter: (contract: ContractConfig) => Emitter;
export declare const jestEmitter: (contract: ContractConfig, { stories, story, lists }: JestConfig) => Emitter;
export type Output = {
    readonly directory: string;
    readonly emitter: Emitter;
};
/** What a contract compiles to, each output in a directory of its own. */
export declare const outputsOf: (contract: ContractConfig) => Output[];
/** pending-steps.md lists the patterns seen twice or more; status.json has every one. */
export declare const reporters: () => Reporter[];
