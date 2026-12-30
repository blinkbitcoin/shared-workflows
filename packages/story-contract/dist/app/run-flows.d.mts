import type { ExecutionPlan } from '../domain/ir.mts';
import type { ScenarioOutcome } from '../domain/outcome.mts';
import { type RunPick, type RunVariant } from '../domain/run.mts';
import type { Status } from '../domain/status.mts';
import type { DevicePreparer } from '../ports/device-preparer.mts';
import type { DeviceProbe } from '../ports/device-probe.mts';
import type { FlowRunner } from '../ports/flow-runner.mts';
export type RunFlowsDeps = {
    readonly runner: FlowRunner;
    readonly probe: DeviceProbe;
    /** Readies the device for the run (animations off) and puts it back after. */
    readonly preparer: DevicePreparer;
    /** Told what runs and what is skipped, before the run starts. */
    readonly announce: (pick: RunPick) => void;
};
export type RunRow = {
    readonly variant: RunVariant;
    readonly status: Status;
    /** Whether the device or the runner failed it first, so it ran a second time. */
    readonly retried: boolean;
    /** Whether the device or the runner failed it both times: that says nothing of the story. */
    readonly infrastructure: boolean;
    /** Where what the failed flow left (screenshots, logs) was kept, or null. */
    readonly artifacts: string | null;
    /** What the flow matched but warns about, such as text only in another case. */
    readonly warnings: readonly string[];
};
export type RunResult = {
    readonly pick: RunPick;
    /** One per variant that ran: green or red. */
    readonly rows: readonly RunRow[];
};
/**
 * Runs the variants that can run, each from the flow file `fileOf` gives its plan, and answers
 * what each came to; device-only variants are skipped unless a physical device is attached.
 */
export declare const runFlows: (deps: RunFlowsDeps, outcomes: readonly ScenarioOutcome[], fileOf: (plan: ExecutionPlan) => string) => Promise<RunResult>;
