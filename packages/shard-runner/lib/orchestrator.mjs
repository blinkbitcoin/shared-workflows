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
}) => {
  if (!Number.isInteger(concurrency) || concurrency < 1) {
    throw new Error(`concurrency must be a positive integer, got ${concurrency}`);
  }
  const startedAt = Date.now();
  const queue = [...shards];
  const results = [];
  const destroyErrors = [];

  const worker = async () => {
    while (queue.length > 0) {
      const shard = queue.shift();
      let instance = null;
      const shardStart = Date.now();
      try {
        onEvent({ type: 'provision:start', shardId: shard.id, provider: provider.name });
        instance = await provider.provision({ shardId: shard.id, index: shard.index });
        onEvent({ type: 'run:start', shardId: shard.id, instanceId: instance.id });
        const result = await provider.run(instance, shard, command);
        const entry = { ...result, slices: shard.slices, durationMs: Date.now() - shardStart };
        results.push(entry);
        onEvent({ type: 'run:end', shardId: shard.id, instanceId: instance.id, passed: entry.passed });
      } catch (err) {
        const entry = {
          shardId: shard.id,
          instanceId: instance?.id ?? null,
          slices: shard.slices,
          passed: false,
          exitCode: 1,
          stdout: '',
          stderr: String(err instanceof Error ? err.message : err),
          durationMs: Date.now() - shardStart,
        };
        results.push(entry);
        onEvent({ type: 'run:error', shardId: shard.id, error: entry.stderr });
      } finally {
        if (instance !== null) {
          try {
            await provider.destroy(instance);
            onEvent({ type: 'destroy:end', shardId: shard.id, instanceId: instance.id });
          } catch (err) {
            const msg = String(err instanceof Error ? err.message : err);
            destroyErrors.push({ shardId: shard.id, instanceId: instance.id, error: msg });
            onEvent({ type: 'destroy:error', shardId: shard.id, instanceId: instance.id, error: msg });
          }
        }
      }
    }
  };

  const workers = Array.from({ length: Math.min(concurrency, shards.length) }, () => worker());
  await Promise.all(workers);
  results.sort((a, b) => a.shardId.localeCompare(b.shardId, undefined, { numeric: true }));

  const passed = results.filter((r) => r.passed).length;
  const failed = results.length - passed;
  return {
    provider: provider.name,
    totalShards: shards.length,
    passed,
    failed,
    destroyErrors,
    durationMs: Date.now() - startedAt,
    results,
  };
};
