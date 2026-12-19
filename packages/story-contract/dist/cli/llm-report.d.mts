import { type Spend } from '../app/budget.mts';
import type { BatchEstimate } from '../app/estimate-proposals.mts';
import type { ProposeResult } from '../app/propose-steps.mts';
import type { LlmProposer } from '../ports/llm-proposer.mts';
import type { Logger } from '../ports/logger.mts';
import type { CliArgs } from './args.mts';
export declare const reportEstimates: (estimates: readonly BatchEstimate[], { provider, args }: {
    readonly provider: LlmProposer;
    readonly args: CliArgs;
}, logger: Logger) => void;
export declare const reportProposals: (result: ProposeResult, logger: Logger) => void;
export declare const reportSpend: (spend: Spend, provider: LlmProposer, logger: Logger) => void;
/** How many pending patterns propose left out as declined, and the declined ones gone since. */
export declare const reportDeclined: ({ skipped, gone }: {
    readonly skipped: number;
    readonly gone: readonly string[];
}, logger: Logger) => void;
