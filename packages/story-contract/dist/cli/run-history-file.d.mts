import type { RunRow } from '../app/run-flows.mts';
import { type Flaky } from '../domain/run-history.mts';
import type { Runtime } from './runtime.mts';
export declare const HISTORY_FILE = "run-history.json";
/** The history file's content; a missing file is no history. */
export declare const readHistory: (runtime: Runtime, file: string) => Promise<import("../domain/run-history.mts").RunHistory>;
/** Adds the run's rows to the history file and answers the variants it shows to be flaky. */
export declare const recordHistory: (runtime: Runtime, { reports, rows, fileOf, }: {
    readonly reports: string;
    readonly rows: readonly RunRow[];
    /** The flow file each row ran, whose hash tells one flow from another. */
    readonly fileOf: (row: RunRow) => string;
}) => Promise<Flaky[]>;
