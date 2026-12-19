import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { runShards } from './lib/orchestrator.mjs';

const shards = [
  { index: 0, id: 'shard-1', slices: ['a'], flows: [], weight: 1 },
  { index: 1, id: 'shard-2', slices: ['b'], flows: [], weight: 1 },
];

describe('runShards', () => {
  it('runs shards with bounded concurrency and always destroys provisioned instances', async () => {
    const destroyed = [];
    const events = [];
    const provider = {
      name: 'fake',
      async provision({ shardId }) {
        return { id: `inst-${shardId}`, provider: 'fake', meta: {} };
      },
      async run(instance, shard) {
        return {
          shardId: shard.id,
          instanceId: instance.id,
          passed: shard.id === 'shard-1',
          exitCode: shard.id === 'shard-1' ? 0 : 1,
          stdout: '',
          stderr: '',
        };
      },
      async destroy(instance) {
        destroyed.push(instance.id);
      },
    };

    const summary = await runShards({
      shards,
      provider,
      command: 'test',
      concurrency: 2,
      onEvent: (e) => events.push(e.type),
    });
    assert.equal(summary.passed, 1);
    assert.equal(summary.failed, 1);
    assert.deepEqual(destroyed.sort(), ['inst-shard-1', 'inst-shard-2']);
    assert.ok(events.includes('destroy:end'));
  });

  it('records provision/run/destroy exceptions without leaking instances', async () => {
    const provider = {
      name: 'flaky',
      async provision({ shardId }) {
        if (shardId === 'shard-1') throw new Error('provision boom');
        return { id: 'inst-2', provider: 'flaky', meta: {} };
      },
      async run() {
        throw 'run string error';
      },
      async destroy() {
        throw new Error('destroy boom');
      },
    };

    const summary = await runShards({ shards, provider, command: 'test' });
    assert.equal(summary.failed, 2);
    assert.equal(summary.results[0].stderr, 'provision boom');
    assert.equal(summary.results[1].stderr, 'run string error');
    assert.equal(summary.destroyErrors.length, 1);
    assert.equal(summary.destroyErrors[0].error, 'destroy boom');
  });

  it('records a destroy that throws something other than an Error as that value', async () => {
    const provider = {
      name: 'stringly',
      provision: async ({ shardId }) => ({ id: `inst-${shardId}`, provider: 'stringly', meta: {} }),
      run: async (instance, shard) => ({ shardId: shard.id, instanceId: instance.id, passed: true, exitCode: 0, stdout: '', stderr: '' }),
      async destroy() {
        throw 'destroy string error';
      },
    };
    const summary = await runShards({ shards: shards.slice(0, 1), provider, command: 'test' });
    assert.equal(summary.passed, 1);
    assert.deepEqual(summary.destroyErrors, [{ shardId: 'shard-1', instanceId: 'inst-shard-1', error: 'destroy string error' }]);
  });

  it('handles empty shards and rejects invalid concurrency', async () => {
    const provider = { name: 'noop', provision: async () => {}, run: async () => {}, destroy: async () => {} };
    const empty = await runShards({ shards: [], provider, command: 'test' });
    assert.equal(empty.totalShards, 0);
    await assert.rejects(() => runShards({ shards, provider, command: 'test', concurrency: 0 }), /positive integer/);
  });
});
