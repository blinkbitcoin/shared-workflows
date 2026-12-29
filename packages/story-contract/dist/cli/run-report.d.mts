import type { RunResult } from '../app/run-flows.mts';
import type { Flaky } from '../domain/run-history.mts';
import type { Logger } from '../ports/logger.mts';
/** What came of the run, for a person: each red, each warning, then the totals. */
export declare const reportRun: (result: RunResult, flaky: readonly Flaky[], logger: Logger) => void;
/** What came of the run, for a program, with what only that kind of run has to say. */
export declare const runJson: (result: RunResult, flaky: readonly Flaky[], more?: Readonly<Record<string, unknown>>) => string;
