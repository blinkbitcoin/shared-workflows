import type { CompileResult } from '../app/compile-flows.mts';
import type { ReportResult } from '../app/report-status.mts';
import type { RuntimeResult } from '../app/run-runtime.mts';
import { type ScenarioOutcome, type StatusReport } from '../domain/report.mts';
import type { Logger } from '../ports/logger.mts';
/**
 * One line of counts, the same for every command: the scenarios (each at its worst variant),
 * then the variants (a scenario in one namespace) when some scenario has more than one.
 */
export declare const summaryLine: ({ total, variants }: StatusReport) => string;
export declare const reportCompile: (result: CompileResult, directory: string, logger: Logger) => void;
export declare const reportStatusFiles: (result: ReportResult, where: {
    readonly directory: string;
    readonly check: boolean;
}, logger: Logger) => void;
export declare const reportRuntime: (result: RuntimeResult, outcomes: readonly ScenarioOutcome[], logger: Logger) => void;
