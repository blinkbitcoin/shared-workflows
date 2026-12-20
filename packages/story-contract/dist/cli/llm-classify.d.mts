import { type ClassifyEstimate, type ClassifyResult } from '../app/classify-namespaces.mts';
import type { Logger } from '../ports/logger.mts';
import type { CliArgs } from './args.mts';
import type { Prepared } from './contract-commands.mts';
import type { Runtime } from './runtime.mts';
export declare const reportEstimates: (estimates: readonly ClassifyEstimate[], logger: Logger) => void;
export declare const reportClassification: (result: ClassifyResult, logger: Logger) => void;
export declare const classifyCommand: (args: CliArgs, runtime: Runtime, prepared: Prepared) => Promise<void>;
