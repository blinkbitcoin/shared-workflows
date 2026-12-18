import type { Shard } from './sharding.d.mts';

export type ExecResult = {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
};

export type ExecFn = (
  cmd: string,
  args: readonly string[],
  options?: Record<string, unknown>,
) => Promise<ExecResult>;

export type RunnerInstance = {
  readonly id: string;
  readonly provider: string;
  readonly meta: Readonly<Record<string, unknown>>;
};

export type ShardResult = {
  readonly shardId: string;
  readonly instanceId: string | null;
  readonly passed: boolean;
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
};

export type RunnerProvider = {
  readonly name: string;
  provision(spec: { readonly shardId: string; readonly index: number }): Promise<RunnerInstance>;
  run(instance: RunnerInstance, shard: Shard, command: string): Promise<ShardResult>;
  destroy(instance: RunnerInstance): Promise<void>;
};

export type RunSummary = {
  readonly provider: string;
  readonly totalShards: number;
  readonly passed: number;
  readonly failed: number;
  readonly destroyErrors: readonly {
    readonly shardId: string;
    readonly instanceId: string;
    readonly error: string;
  }[];
  readonly durationMs: number;
  readonly results: readonly (ShardResult & {
    readonly slices: readonly string[];
    readonly durationMs: number;
  })[];
};

export function runShards(options: {
  readonly shards: readonly Shard[];
  readonly provider: RunnerProvider;
  readonly command: string;
  readonly concurrency?: number;
  readonly onEvent?: (event: Record<string, unknown>) => void;
}): Promise<RunSummary>;
