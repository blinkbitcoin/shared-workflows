import { type StoryFilter, type StoryScenarios } from '../app/read-stories.mts';
import { type ResolveDeps } from '../app/resolve-plans.mts';
import type { ContractConfig } from '../domain/contract-config.mts';
import type { FlowScope } from '../domain/flows.mts';
import type { ScenarioOutcome } from '../domain/report.mts';
import type { Orphan } from '../domain/review.mts';
import { type Selected } from '../domain/run-selection.mts';
import type { StepResolver } from '../ports/step-resolver.mts';
import { type Picked } from './affected-stories.mts';
import type { CliArgs } from './args.mts';
import type { Runtime } from './runtime.mts';
export type Prepared = {
    readonly contract: ContractConfig;
    readonly outputDir: string;
    readonly stories: readonly StoryScenarios[];
    /** One per variant: a scenario in one of its namespaces. */
    readonly outcomes: readonly ScenarioOutcome[];
    readonly scope: FlowScope;
    /** The resolve deps the outcomes came from, the classifier among them. */
    readonly deps: ResolveDeps;
    /** Reviewed entries for no scenario: listed in the reports, never fatal. */
    readonly orphans: readonly Orphan[];
};
/** What one run takes: `outcomes` are its own, `every` all the filter gave. */
export type Running = Prepared & Pick<Selected, 'leftOut'> & {
    readonly every: Prepared['outcomes'];
    readonly picked: Picked;
};
/** Builds the LLM slot's resolver once the contract is known; compile never passes one. */
export type LlmSlot = (contract: ContractConfig) => Promise<StepResolver>;
/** Config, stories, resolver chain, then every selected scenario resolved: what all share. */
export declare const prepare: (args: CliArgs, runtime: Runtime, options: {
    readonly filter: StoryFilter;
    readonly llm?: LlmSlot;
}) => Promise<Prepared>;
export declare const compileCommand: (args: CliArgs, runtime: Runtime) => Promise<void>;
declare const reportCommand: (args: CliArgs, runtime: Runtime) => Promise<void>;
/**
 * `run`: the committed flows on a device, or with --runtime, the plans emitted afresh into a
 * scratch directory; `--runtime --dry-run` stops before the device. With --llm (runtime
 * mode only), the chain's LLM slot plans what the library leaves pending; its plans are used
 * for this run alone, never written.
 */
export declare const runCommand: (llmSlot: (args: CliArgs, runtime: Runtime) => LlmSlot | undefined) => (args: CliArgs, runtime: Runtime) => Promise<void>;
export declare const CONTRACT_COMMANDS: {
    readonly compile: typeof compileCommand;
    readonly report: typeof reportCommand;
};
export {};
