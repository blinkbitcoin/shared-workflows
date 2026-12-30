import type { ContractConfig } from '../domain/contract-config.mts';
import type { ScenarioOutcome } from '../domain/outcome.mts';
import type { CliArgs } from './args.mts';
import type { Runtime } from './runtime.mts';
type Resolved = {
    readonly contract: ContractConfig;
    readonly outcomes: readonly ScenarioOutcome[];
};
/** With `--affected`: how many could run, and why every one does; null without. */
export type Picked = {
    readonly of: number;
    readonly why: string | null;
} | null;
/** With `--affected`, the variants the change can affect and the smoke set; else no pick. */
export declare const pickedBy: ({ affected: record }: CliArgs, runtime: Runtime, { contract, outcomes }: Resolved) => Promise<{
    readonly affected: ReadonlySet<string> | null;
    readonly picked: Picked;
}>;
export {};
