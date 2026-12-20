import type { ClassifyBatch } from '../domain/classification.mts';
import type { LlmRequest } from '../domain/llm.mts';
import type { NamespaceConfig } from '../domain/namespaces.mts';
import type { FileSystem } from '../ports/file-system.mts';
import type { LlmProposer } from '../ports/llm-proposer.mts';
export type ClassifyDeps = {
    readonly fs: FileSystem;
    /** The provider, behind the answer cache and the ceiling. */
    readonly proposer: LlmProposer;
};
export type ClassifyWorkspace = {
    readonly config: NamespaceConfig;
    /** The imported stories' directory, and each story's feature file in it, by story id. */
    readonly outputDir: string;
    readonly features: ReadonlyMap<string, string>;
};
/** The shared context: the rules and the namespaces with what they mean. */
export declare const classifyContext: (config: NamespaceConfig) => string;
/** One batch as a request: its scenarios by key, then the stories they come from. */
export declare const classifyRequest: (deps: ClassifyDeps, ws: ClassifyWorkspace, batch: ClassifyBatch) => Promise<LlmRequest>;
export type ClassifyOutcome = {
    readonly batch: string;
    readonly valid: number;
    readonly rejected: number;
    readonly files: readonly string[];
};
/** Where a batch's proposed overlay entries go: `proposed/` beside the overlay. */
export declare const proposedOverlayFile: (config: NamespaceConfig, batch: string) => string;
export type ClassifyResult = {
    readonly batches: readonly ClassifyOutcome[];
    /** Why the run stopped before its last batch (a ceiling reached), or null. */
    readonly stopped: string | null;
};
/** Every batch in order; a ceiling or a failing provider stops the run, keeping what is written. */
export declare const runClassification: (deps: ClassifyDeps, ws: ClassifyWorkspace, batches: readonly ClassifyBatch[]) => Promise<ClassifyResult>;
export type ClassifyEstimate = {
    readonly batch: string;
    readonly scenarios: number;
    readonly inputTokens: number;
    readonly cached: boolean;
};
/** A dry run's plan: per batch, its scenarios, its input tokens and whether it is cached. */
export declare const estimateClassification: (deps: ClassifyDeps, ws: ClassifyWorkspace & {
    readonly cacheDir: string;
}, batches: readonly ClassifyBatch[]) => Promise<ClassifyEstimate[]>;
