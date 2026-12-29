const messageOf = (error) => String(error instanceof Error ? error.message : error);
const destroy = async (run, shardId, instance) => {
    const instanceId = instance.id;
    try {
        await run.provider.destroy(instance);
        run.onEvent({ type: 'destroy:end', shardId, instanceId });
    }
    catch (caught) {
        const error = messageOf(caught);
        run.destroyErrors.push({ shardId, instanceId, error });
        run.onEvent({ type: 'destroy:error', shardId, instanceId, error });
    }
};
const runShard = async (run, shard) => {
    const { provider, onEvent, results } = run;
    const { id: shardId, slices } = shard;
    const startedAt = Date.now();
    let instance = null;
    try {
        onEvent({ type: 'provision:start', shardId, provider: provider.name });
        instance = await provider.provision({ shardId, index: shard.index });
        onEvent({ type: 'run:start', shardId, instanceId: instance.id });
        const result = await provider.run(instance, shard, run.command);
        results.push({ ...result, slices, durationMs: Date.now() - startedAt });
        onEvent({ type: 'run:end', shardId, instanceId: instance.id, passed: result.passed });
    }
    catch (caught) {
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
    }
    finally {
        if (instance !== null)
            await destroy(run, shardId, instance);
    }
};
/**
 * Runs a list of shards across a pluggable RunnerProvider with bounded concurrency.
 * Every provisioned instance is guaranteed to be destroyed in a `finally` block so cloud
 * runners never leak even when a shard fails or throws.
 */
export const runShards = async ({ shards, provider, command, concurrency = shards.length || 1, onEvent = () => { }, }) => {
    if (!Number.isInteger(concurrency) || concurrency < 1) {
        throw new Error(`concurrency must be a positive integer, got ${concurrency}`);
    }
    const startedAt = Date.now();
    const run = { provider, command, onEvent, results: [], destroyErrors: [] };
    // One iterator, shared: each worker takes the next shard when it is done with its last.
    const queue = shards.values();
    const worker = async () => {
        for (const shard of queue)
            await runShard(run, shard);
    };
    await Promise.all(Array.from({ length: Math.min(concurrency, shards.length) }, worker));
    const results = run.results.toSorted((a, b) => a.shardId.localeCompare(b.shardId, undefined, { numeric: true }));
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
