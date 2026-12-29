import type { RunnerProvider, ShardResult } from './provider.mts';
import type { Shard } from './sharding.mts';
export type { ExecFn, ExecResult, RunnerInstance, RunnerProvider, ShardResult, } from './provider.mts';
export type RunEvent = {
    readonly type: 'provision:start';
    readonly shardId: string;
    readonly provider: string;
} | {
    readonly type: 'run:start';
    readonly shardId: string;
    readonly instanceId: string;
} | {
    readonly type: 'run:end';
    readonly shardId: string;
    readonly instanceId: string;
    readonly passed: boolean;
} | {
    readonly type: 'run:error';
    readonly shardId: string;
    readonly error: string;
} | {
    readonly type: 'destroy:end';
    readonly shardId: string;
    readonly instanceId: string;
} | {
    readonly type: 'destroy:error';
    readonly shardId: string;
    readonly instanceId: string;
    readonly error: string;
};
type RunResult = ShardResult & {
    readonly slices: readonly string[];
    readonly durationMs: number;
};
type DestroyError = {
    readonly shardId: string;
    readonly instanceId: string;
    readonly error: string;
};
export type RunSummary = {
    readonly provider: string;
    readonly totalShards: number;
    readonly passed: number;
    readonly failed: number;
    readonly destroyErrors: readonly DestroyError[];
    readonly durationMs: number;
    readonly results: readonly RunResult[];
};
export type RunOptions = {
    readonly shards: readonly Shard[];
    readonly provider: RunnerProvider;
    readonly command: string;
    readonly concurrency?: number;
    readonly onEvent?: (event: RunEvent) => void;
};
/**
 * Runs a list of shards across a pluggable RunnerProvider with bounded concurrency.
 * Every provisioned instance is guaranteed to be destroyed in a `finally` block so cloud
 * runners never leak even when a shard fails or throws.
 */
export declare const runShards: ({ shards, provider, command, concurrency, onEvent, }: RunOptions) => Promise<RunSummary>;
