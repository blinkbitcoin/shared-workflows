import type { BetaMessage, MessageCreateParamsNonStreaming } from '@anthropic-ai/sdk/resources/beta/messages/messages';
import type { FileSystem } from '../ports/file-system.mts';
import type { LlmProposer } from '../ports/llm-proposer.mts';
export declare const API_MODEL = "claude-opus-5-5";
/** The part of the SDK client the adapter uses, so a test can hand it a fake. */
export type ApiClient = {
    readonly beta: {
        readonly messages: {
            countTokens(params: CountParams): Promise<{
                readonly input_tokens: number;
            }>;
            stream(params: StreamParams): {
                finalMessage(): Promise<BetaMessage>;
            };
        };
    };
};
type StreamParams = MessageCreateParamsNonStreaming & {
    readonly fallbacks?: 'default';
};
type CountParams = Pick<MessageCreateParamsNonStreaming, 'model' | 'system' | 'messages' | 'output_config' | 'betas'>;
export type ApiProposerOptions = {
    readonly fs: FileSystem;
    /** Whether ANTHROPIC_API_KEY is set; the key itself never reaches this code. */
    readonly hasKey: boolean;
    /** The SDK client, made on first use. */
    readonly client: () => Promise<ApiClient>;
};
export declare const anthropicApiProposer: (options: ApiProposerOptions) => LlmProposer;
/**
 * The SDK's client, loaded on first use so no other command pays for it. It reads
 * ANTHROPIC_API_KEY itself, and retries rate limits (429, honouring retry-after) and server
 * errors with backoff, four times.
 */
export declare const anthropicSdkClient: () => Promise<ApiClient>;
export {};
