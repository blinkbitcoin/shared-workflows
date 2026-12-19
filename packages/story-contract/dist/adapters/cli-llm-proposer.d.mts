import { type LlmUsage } from '../domain/llm.mts';
import type { FileSystem } from '../ports/file-system.mts';
import type { LlmProposer } from '../ports/llm-proposer.mts';
import type { ProcessRunner } from '../ports/process-runner.mts';
import type { CliProviderSpec } from './cli-llm-providers.mts';
export type CliProposerOptions = {
    readonly runner: ProcessRunner;
    readonly fs: FileSystem;
    /** The user's home directory, for credential-file probes. */
    readonly home: string;
};
/** Usage as Claude Code, Grok and Antigravity report it, or null when there is none. */
export declare const usageOf: (document: unknown) => LlmUsage | null;
export declare const cliLlmProposer: (spec: CliProviderSpec, options: CliProposerOptions) => LlmProposer;
