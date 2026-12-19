import type { ExecutionPlan } from '../domain/ir.mts';
import type { ScenarioOutcome } from '../domain/report.mts';
import type { Emitter } from '../ports/emitter.mts';
import type { FileSystem } from '../ports/file-system.mts';
export type RuntimeDeps = {
    readonly fs: FileSystem;
    readonly emitter: Emitter;
};
export type RuntimeResult = {
    /** The scratch directory the flows were emitted into; nothing is committed. */
    readonly directory: string;
    readonly plans: readonly ExecutionPlan[];
    readonly files: number;
};
/**
 * Runtime mode: the same plans as compile-time mode, emitted into a scratch directory to run
 * at once. A dry run stops there and leaves the directory for inspection.
 */
export declare const runRuntime: (deps: RuntimeDeps, outcomes: readonly ScenarioOutcome[]) => Promise<RuntimeResult>;
