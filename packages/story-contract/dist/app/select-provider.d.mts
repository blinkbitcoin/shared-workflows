import type { Billing } from '../domain/llm.mts';
import type { LlmProposer } from '../ports/llm-proposer.mts';
export declare const AUTO = "auto";
export type Detection = {
    readonly name: string;
    readonly billing: Billing;
    readonly ok: boolean;
    readonly reason: string;
};
export type ProviderChoice = {
    readonly proposer: LlmProposer;
    readonly detected: readonly Detection[];
};
export declare const selectProvider: (proposers: readonly LlmProposer[], wanted: string) => Promise<ProviderChoice>;
/** The detection as lines for the log: what was found, and which one answers. */
export declare const detectionLines: ({ proposer, detected }: ProviderChoice) => string[];
