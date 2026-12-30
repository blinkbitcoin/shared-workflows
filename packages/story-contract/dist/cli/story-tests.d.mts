import type { ContractConfig } from '../domain/contract-config.mts';
import type { ExecutionPlan } from '../domain/ir.mts';
import type { JestConfig } from '../domain/jest-config.mts';
import type { ScenarioOutcome } from '../domain/outcome.mts';
export type EmittedTest = {
    readonly file: string;
    readonly text: string;
};
export declare const isSerialTest: (file: string) => boolean;
/**
 * The test of each plan. Every scenario of a story is emitted, also when another machine runs
 * it: what the contract's lists say is of the story, and is checked against all of it.
 */
export declare const emittedTests: (contract: ContractConfig, jest: JestConfig, outcomes: readonly ScenarioOutcome[]) => ((plan: ExecutionPlan) => EmittedTest);
