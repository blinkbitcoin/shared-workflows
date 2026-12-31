import type { ExecutionPlan } from './ir.mts';
import type { ScenarioOutcome } from './outcome.mts';
import type { Status } from './status.mts';
/**
 * What one flow came to on the device. A failure of the device or the runner itself (the
 * device went offline, the runner's driver died), not of an assertion, is `infrastructure`:
 * worth running again, where a failed assertion never is.
 */
export type FlowVerdict = {
    readonly passed: boolean;
    readonly message: string;
    readonly infrastructure: boolean;
    /** Where the runner kept what a failed flow left (screenshots, logs), when it kept any. */
    readonly artifacts?: string;
    /** What the flow matched but warns about, such as text only in another case. */
    readonly warnings?: readonly string[];
};
export type RunPick = {
    /** Every variant that runs, by its variant name. */
    readonly run: readonly RunVariant[];
    /** Device-only variants skipped because no physical device is attached. */
    readonly deviceSkipped: readonly ScenarioOutcome[];
    /** How many variants of each other status were left out. */
    readonly held: Readonly<Record<string, number>>;
};
export type RunVariant = {
    readonly name: string;
    readonly outcome: ScenarioOutcome;
    readonly plan: ExecutionPlan;
};
/** How many variants no run plays yet, by their status. */
export declare const heldOf: (outcomes: readonly ScenarioOutcome[]) => Record<string, number>;
/** The variants a run takes, given whether a physical device is attached. */
export declare const pickRunnable: (outcomes: readonly ScenarioOutcome[], hasDevice: boolean) => RunPick;
/** The loud warning for device-only variants skipped, or null when none were. */
export declare const deviceWarning: (skipped: readonly ScenarioOutcome[]) => string | null;
/** A variant's run status from its verdict; a flow the runner did not report is red. */
export declare const runStatus: (verdict: FlowVerdict | undefined) => Status;
