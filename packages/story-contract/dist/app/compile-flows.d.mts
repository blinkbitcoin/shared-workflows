import { type FlowScope } from '../domain/flows.mts';
import { type ScenarioOutcome, type StatusReport } from '../domain/report.mts';
import type { Orphan } from '../domain/review.mts';
import type { TreeDiff } from '../domain/tree.mts';
import type { Emitter } from '../ports/emitter.mts';
import type { FileSystem } from '../ports/file-system.mts';
export type CompileDeps = {
    readonly fs: FileSystem;
    readonly emitter: Emitter;
};
export type CompileOptions = {
    /** Absolute path of the flows directory; the compiler owns what its emitter writes there. */
    readonly directory: string;
    /** The part of it this compile owns: all of it, an area, or one story. */
    readonly scope: FlowScope;
    /** Fail when the flows on disk differ from what compiling gives; write nothing. */
    readonly check: boolean;
    /** Fail when any scenario is pending. */
    readonly strict: boolean;
    /** Reviewed entries for no scenario, for the report. */
    readonly orphans: readonly Orphan[];
};
export type CompileResult = {
    readonly kind: 'written' | 'checked';
    readonly diff: TreeDiff;
    readonly report: StatusReport;
};
/**
 * Compile-time mode: the plans as flow files (one per variant), committed and reviewed.
 * Writes what changed and deletes flows no variant compiles to any more, only inside the
 * flows directory and scope. A variant that needs review has no flow, and does not fail it.
 */
export declare const compileFlows: (deps: CompileDeps, outcomes: readonly ScenarioOutcome[], options: CompileOptions) => Promise<CompileResult>;
