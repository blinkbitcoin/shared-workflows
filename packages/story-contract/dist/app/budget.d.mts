import { type LlmRequest } from '../domain/llm.mts';
import type { LlmProposer } from '../ports/llm-proposer.mts';
export type Ceiling = {
    readonly maxCostUsd: number;
    readonly maxRequests: number;
};
export type Spend = {
    requests: number;
    inputTokens: number;
    outputTokens: number;
    costUsd: number;
};
export declare const newSpend: () => Spend;
export type Budget = {
    readonly ceiling: Ceiling;
    readonly spend: Spend;
};
export declare const dollars: (value: number) => string;
/** The most the request could cost: its input as counted, and all the output it may write. */
export declare const worstCost: (proposer: LlmProposer, request: LlmRequest) => Promise<number>;
/** The proposer, stopped by the ceiling before a request would break it; `spend` adds up. */
export declare const budgetedProposer: (proposer: LlmProposer, budget: Budget) => LlmProposer;
