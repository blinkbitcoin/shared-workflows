import type { ProposalBatch } from '../domain/proposal-batches.mts';
import { type ProposeDeps, type ProposeWorkspace } from './propose-steps.mts';
/** A guess at the output a pattern takes, thinking included; for the estimate alone. */
export declare const OUTPUT_TOKENS_PER_PATTERN = 1500;
export type BatchEstimate = {
    readonly batch: string;
    readonly patterns: number;
    readonly steps: number;
    readonly images: number;
    readonly inputTokens: number;
    readonly outputTokens: number;
    readonly cached: boolean;
    /** Pay-per-token only: the expected and the worst-case cost in US dollars. */
    readonly costUsd: number | null;
    readonly worstCostUsd: number | null;
};
export declare const estimateProposals: (deps: ProposeDeps, ws: ProposeWorkspace & {
    readonly cacheDir: string;
}, batches: readonly ProposalBatch[]) => Promise<BatchEstimate[]>;
