import type { PhoneShop } from '../adapters/web/web-flow-runner.mts';
import type { WebConfig } from '../domain/web-config.mts';
import type { FileSystem } from '../ports/file-system.mts';
import type { Logger } from '../ports/logger.mts';
import type { ProcessRunner } from '../ports/process-runner.mts';
/** Everything the CLI takes from the process, so a test can hand it fakes instead. */
export type Runtime = {
    readonly fs: FileSystem;
    readonly runner: ProcessRunner;
    readonly logger: Logger;
    readonly cwd: string;
    /** The process's environment: read for flags and to see a key is set, never printed. */
    readonly env: Readonly<Record<string, string | undefined>>;
    readonly home: string;
    loadModule(file: string): Promise<unknown>;
    /** Loads a module afresh, past the module cache: a proposal is rewritten between loads. */
    loadFresh(file: string): Promise<unknown>;
    /** Settles when the process is asked to stop (Ctrl-C, SIGTERM): what a service waits on. */
    untilStopped(): Promise<void>;
    /** The time now, ISO 8601. */
    now(): string;
    /** Settles after the given milliseconds. */
    wait(ms: number): Promise<void>;
    /** Starts the browser `run --web` plays the stories in. */
    openBrowser(config: WebConfig): Promise<PhoneShop>;
    readonly fetch: typeof fetch;
};
export declare const nodeRuntime: () => Runtime;
