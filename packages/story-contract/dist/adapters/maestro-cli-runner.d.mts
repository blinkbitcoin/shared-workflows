import type { FlowVerdict } from '../domain/run.mts';
import type { FileSystem } from '../ports/file-system.mts';
import type { FlowRunner } from '../ports/flow-runner.mts';
import type { ProcessRunner } from '../ports/process-runner.mts';
export type MaestroCliOptions = {
    readonly runner: ProcessRunner;
    readonly fs: FileSystem;
    /** The program, `maestro` unless the consumer names another. */
    readonly command: string;
    /** Passed to every flow as `-e NAME=value` (the app id, the fixture service's URL). */
    readonly env: Readonly<Record<string, string>>;
    /** The device to run on (`--device`), or null for the one Maestro picks. */
    readonly device: string | null;
    /** Where the flows' paths are relative to, and Maestro runs. */
    readonly cwd: string;
    /**
     * Where a failed flow's debug output (screenshots, its log, its commands) is kept, under
     * the flow's name; null keeps nothing. Everything else Maestro writes is scratch.
     */
    readonly artifacts: string | null;
};
/**
 * Each flow's log, by the flow's name: the JUnit report often says only "Unknown error",
 * where the log says what failed (the device went offline, a fixture refused).
 */
export type FlowLogs = ReadonlyMap<string, string>;
/** Each testcase's verdict, by its flow file resolved against `cwd`; logs by flow name. */
export declare const parseJunit: (xml: string, cwd: string, logs?: FlowLogs) => Map<string, FlowVerdict>;
export declare const maestroCliRunner: (options: MaestroCliOptions) => FlowRunner;
