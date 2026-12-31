import type { ContractConfig } from '../domain/contract-config.mts';
import type { ScenarioOutcome } from '../domain/outcome.mts';
import type { CliArgs } from './args.mts';
import type { Runtime } from './runtime.mts';
type Resolved = {
    readonly contract: ContractConfig;
    /** Where the imported stories are. */
    readonly outputDir: string;
    readonly outcomes: readonly ScenarioOutcome[];
};
/**
 * With `--affected`: how many stories there are to run, how many of them the change picks with
 * the smoke set, over all machines, and why it picks every one; null without.
 */
export type Picked = {
    readonly of: number;
    readonly picked: number;
    readonly why: string | null;
} | null;
/** With `--affected`, the variants the change can affect and the smoke set; else no pick. */
export declare const pickedBy: ({ affected: record }: CliArgs, runtime: Runtime, resolved: Resolved) => Promise<{
    readonly affected: ReadonlySet<string> | null;
    readonly picked: Picked;
}>;
export {};
