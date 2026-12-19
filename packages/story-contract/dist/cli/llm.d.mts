import { type Spend } from '../app/budget.mts';
import type { ContractConfig } from '../domain/contract-config.mts';
import type { LlmProposer } from '../ports/llm-proposer.mts';
import type { CliArgs } from './args.mts';
import type { Runtime } from './runtime.mts';
/** The library's own directory, for the DSL reference and its TypeScript. */
export declare const LIBRARY_ROOT: string;
export declare const DEFAULTS: {
    readonly top: 20;
    readonly maxCostUsd: 2;
    readonly maxRequests: 10;
};
export declare const llmEnabled: (args: CliArgs, runtime: Runtime) => boolean;
export declare const assertLlm: (args: CliArgs, runtime: Runtime) => void;
/** Every provider: the subscription CLIs in the configured order, then the pay-per-token API. */
export declare const providers: (runtime: Runtime, order: readonly string[]) => LlmProposer[];
/** The provider `--provider` names (auto by default), the detection logged, the API loudly. */
export declare const chooseProvider: (args: CliArgs, runtime: Runtime, contract: ContractConfig) => Promise<LlmProposer>;
/** The provider behind the ceiling, and the cache in front of both, so a re-run is free. */
export declare const guarded: (proposer: LlmProposer, context: {
    readonly runtime: Runtime;
    readonly contract: ContractConfig;
    readonly args: CliArgs;
}, spend: Spend) => LlmProposer;
