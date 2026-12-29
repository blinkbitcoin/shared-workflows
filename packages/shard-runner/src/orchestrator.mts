import type { RunnerInstance, RunnerProvider, ShardResult } from './provider.mts';
import type { Shard } from './sharding.mts';

export type {
  ExecFn,
  ExecResult,
  RunnerInstance,
  RunnerProvider,
  ShardResult,
} from './provider.mts';

export type RunEvent =
  | { readonly type: 'provision:start'; readonly shardId: string; readonly provider: string }
  | { readonly type: 'run:start'; readonly shardId: string; readonly instanceId: string }
  | {
      readonly type: 'run:end';
      readonly shardId: string;
      readonly instanceId: string;
      readonly passed: boolean;
    }
  | { readonly type: 'run:error'; readonly shardId: string; readonly error: string }
  | { readonly type: 'destroy:end'; readonly shardId: string; readonly instanceId: string }
  | {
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

/** One run's settings and what it has collected so far, shared by its workers. */
type Run = {
  readonly provider: RunnerProvider;
  readonly command: string;
  readonly onEvent: (event: RunEvent) => void;
  readonly results: RunResult[];
  readonly destroyErrors: DestroyError[];
};

const messageOf = (error: unknown): string =>
  String(error instanceof Error ? error.message : error);

const destroy = async (run: Run, shardId: string, instance: RunnerInstance): Promise<void> => {
  const instanceId = instance.id;
  try {
    await run.provider.destroy(instance);
    run.onEvent({ type: 'destroy:end', shardId, instanceId });
  } catch (caught) {
    const error = messageOf(caught);
    run.destroyErrors.push({ shardId, instanceId, error });
    run.onEvent({ type: 'destroy:error', shardId, instanceId, error });
  }
};

const runShard = async (run: Run, shard: Shard): Promise<void> => {
  const { provider, onEvent, results } = run;
  const { id: shardId, slices } = shard;
  const startedAt = Date.now();
  let instance: RunnerInstance | null = null;
  try {
    onEvent({ type: 'provision:start', shardId, provider: provider.name });
    instance = await provider.provision({ shardId, index: shard.index });
    onEvent({ type: 'run:start', shardId, instanceId: instance.id });
    const result = await provider.run(instance, shard, run.command);
    results.push({ ...result, slices, durationMs: Date.now() - startedAt });
    onEvent({ type: 'run:end', shardId, instanceId: instance.id, passed: result.passed });
  } catch (caught) {
    const error = messageOf(caught);
    results.push({
      shardId,
      instanceId: instance?.id ?? null,
      slices,
      passed: false,
      exitCode: 1,
      stdout: '',
      stderr: error,
      durationMs: Date.now() - startedAt,
    });
    onEvent({ type: 'run:error', shardId, error });
  } finally {
    if (instance !== null) await destroy(run, shardId, instance);
  }
};

/**
 * Runs a list of shards across a pluggable RunnerProvider with bounded concurrency.
 * Every provisioned instance is guaranteed to be destroyed in a `finally` block so cloud
 * runners never leak even when a shard fails or throws.
 */
export const runShards = async ({
  shards,
  provider,
  command,
  concurrency = shards.length || 1,
  onEvent = () => {},
}: RunOptions): Promise<RunSummary> => {
  if (!Number.isInteger(concurrency) || concurrency < 1) {
    throw new Error(`concurrency must be a positive integer, got ${concurrency}`);
  }
  const startedAt = Date.now();
  const run: Run = { provider, command, onEvent, results: [], destroyErrors: [] };
  // One iterator, shared: each worker takes the next shard when it is done with its last.
  const queue = shards.values();
  const worker = async () => {
    for (const shard of queue) await runShard(run, shard);
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, shards.length) }, worker));

  const results = run.results.toSorted((a, b) =>
    a.shardId.localeCompare(b.shardId, undefined, { numeric: true }),
  );
  const passed = results.filter((result) => result.passed).length;
  return {
    provider: provider.name,
    totalShards: shards.length,
    passed,
    failed: results.length - passed,
    destroyErrors: run.destroyErrors,
    durationMs: Date.now() - startedAt,
    results,
  };
};
