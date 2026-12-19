import type { FixtureCatalog } from '../domain/fixture-catalog.mts';
import type { LlmRequest } from '../domain/llm.mts';
import type { Override } from '../domain/override.mts';
import { type PatternOrder, type ProposalBatch } from '../domain/proposal-batches.mts';
import type { ImportSource } from '../domain/proposal-module.mts';
import { type ScenarioOutcome } from '../domain/report.mts';
import type { StepDefinition } from '../domain/step-definition.mts';
import type { LlmProposer } from '../ports/llm-proposer.mts';
import type { StringCatalog } from '../ports/string-catalog.mts';
import { type StepCheckDeps } from './check-steps.mts';
import { type RequestSetup } from './proposal-requests.mts';
import { type ProposalDirs } from './write-proposals.mts';
export type ProposeDeps = StepCheckDeps & {
    /** The provider, behind the answer cache and the ceiling. */
    readonly proposer: LlmProposer;
    readonly renderOverride: (override: Override) => string;
};
export type ProposeWorkspace = {
    readonly dirs: ProposalDirs;
    readonly requests: Omit<RequestSetup, 'fs' | 'withImages'>;
    /** What a proposed module may import, by specifier from the proposed directory. */
    readonly sources: readonly ImportSource[];
    readonly live: readonly StepDefinition[];
    readonly catalog: StringCatalog;
    /** What the consumer's fixtures make, which overrides are held to; null: unchecked. */
    readonly fixtures: FixtureCatalog | null;
    readonly existingOverrides: ReadonlySet<string>;
    /** Every scenario's hash, by `<story id>--<slug>`. */
    readonly hashes: ReadonlyMap<string, string>;
    readonly outcomes: readonly ScenarioOutcome[];
};
export type BatchOptions = {
    readonly area: string | null;
    readonly top: number;
    readonly order: PatternOrder;
    /** Patterns a reviewer declined (`declined.mts`), left out of every batch. */
    readonly declined?: ReadonlySet<string>;
};
/** Patterns per request: enough to share the context, few enough to review at once. */
export declare const BATCH_SIZE = 10;
export declare const planProposals: (outcomes: readonly ScenarioOutcome[], { area, top, order, declined }: BatchOptions) => ProposalBatch[];
/** The declined patterns still pending, and those no pending step has any more. */
export declare const declinedPending: (outcomes: readonly ScenarioOutcome[], declined: ReadonlySet<string>) => {
    readonly skipped: number;
    readonly gone: readonly string[];
};
export declare const requestFor: (deps: ProposeDeps, ws: ProposeWorkspace, batch: ProposalBatch) => Promise<LlmRequest>;
export type BatchOutcome = {
    readonly batch: string;
    readonly steps: number;
    readonly overrides: number;
    readonly rejected: number;
    readonly files: readonly string[];
};
export type ProposeResult = {
    readonly batches: readonly BatchOutcome[];
    /** Why the run stopped before its last batch (a ceiling reached), or null. */
    readonly stopped: string | null;
};
/** Every batch in order; a ceiling or a failing provider stops the run, and what was done so far stays written. */
export declare const runProposals: (deps: ProposeDeps, ws: ProposeWorkspace, batches: readonly ProposalBatch[]) => Promise<ProposeResult>;
