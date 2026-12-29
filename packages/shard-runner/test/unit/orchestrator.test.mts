import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { type RunEvent, runShards } from '../../src/orchestrator.mts';
import { fakeProvider, instanceOf, shardOf } from '../support.mts';

const shards = [shardOf(0, ['custodial/home/h1.yaml']), shardOf(1, ['custodial/send/s1.yaml'])];

describe('runShards', () => {
  it('runs every shard, counts what passed and destroys every instance', async () => {
    const destroyed: string[] = [];
    const base = fakeProvider();
    const provider = fakeProvider({
      run: async (instance, shard, command) => {
        const result = await base.run(instance, shard, command);
        const passed = shard.id === 'shard-1';
        return { ...result, passed, exitCode: passed ? 0 : 1, stdout: command };
      },
      destroy: async (instance) => {
        destroyed.push(instance.id);
      },
    });
    const summary = await runShards({ shards, provider, command: 'test', concurrency: 2 });
    assert.equal(summary.provider, 'fake');
    assert.equal(summary.totalShards, 2);
    assert.equal(summary.passed, 1);
    assert.equal(summary.failed, 1);
    assert.deepEqual(summary.destroyErrors, []);
    assert.deepEqual(
      summary.results.map(({ shardId, instanceId, slices, exitCode, stdout }) => ({
        shardId,
        instanceId,
        slices,
        exitCode,
        stdout,
      })),
      [
        {
          shardId: 'shard-1',
          instanceId: 'inst-shard-1',
          slices: ['custodial/home'],
          exitCode: 0,
          stdout: 'test',
        },
        {
          shardId: 'shard-2',
          instanceId: 'inst-shard-2',
          slices: ['custodial/send'],
          exitCode: 1,
          stdout: 'test',
        },
      ],
    );
    assert.deepEqual(destroyed.toSorted(), ['inst-shard-1', 'inst-shard-2']);
  });

  it('tells each step of a shard in order', async () => {
    const events: RunEvent[] = [];
    const onEvent = (event: RunEvent) => events.push(event);
    await runShards({
      shards: shards.slice(0, 1),
      provider: fakeProvider(),
      command: 't',
      onEvent,
    });
    const at = { shardId: 'shard-1', instanceId: 'inst-shard-1' };
    assert.deepEqual(events, [
      { type: 'provision:start', shardId: 'shard-1', provider: 'fake' },
      { type: 'run:start', ...at },
      { type: 'run:end', ...at, passed: true },
      { type: 'destroy:end', ...at },
    ]);
  });

  it('never runs more shards at once than asked for, and runs each once', async () => {
    let running = 0;
    let most = 0;
    const ran: string[] = [];
    const base = fakeProvider();
    const provider = fakeProvider({
      run: async (instance, shard, command) => {
        running += 1;
        most = Math.max(most, running);
        ran.push(shard.id);
        await new Promise(setImmediate);
        running -= 1;
        return base.run(instance, shard, command);
      },
    });
    const five = [0, 1, 2, 3, 4].map((index) => shardOf(index));
    const summary = await runShards({ shards: five, provider, command: 'test', concurrency: 2 });
    assert.equal(most, 2);
    assert.deepEqual(ran.toSorted(), ['shard-1', 'shard-2', 'shard-3', 'shard-4', 'shard-5']);
    assert.equal(summary.passed, 5);
  });

  it('gives the results in the order of the shard numbers, whichever finished first', async () => {
    const ten = Array.from({ length: 10 }, (_, index) => shardOf(9 - index));
    const summary = await runShards({ shards: ten, provider: fakeProvider(), command: 'test' });
    assert.deepEqual(
      summary.results.map((result) => result.shardId),
      Array.from({ length: 10 }, (_, index) => `shard-${index + 1}`),
    );
  });

  it('records a failed provision, run and destroy, and still destroys what was made', async () => {
    const events: RunEvent[] = [];
    const provider = fakeProvider({
      name: 'flaky',
      provision: async ({ shardId }) => {
        if (shardId === 'shard-1') throw new Error('provision boom');
        return instanceOf('inst-2');
      },
      run: () => Promise.reject('run string error'),
      destroy: () => Promise.reject(new Error('destroy boom')),
    });
    const summary = await runShards({
      shards,
      provider,
      command: 'test',
      onEvent: (event) => events.push(event),
    });
    assert.equal(summary.failed, 2);
    assert.deepEqual(
      summary.results.map(({ instanceId, stderr, exitCode }) => ({ instanceId, stderr, exitCode })),
      [
        { instanceId: null, stderr: 'provision boom', exitCode: 1 },
        { instanceId: 'inst-2', stderr: 'run string error', exitCode: 1 },
      ],
    );
    const lost = { shardId: 'shard-2', instanceId: 'inst-2', error: 'destroy boom' };
    assert.deepEqual(summary.destroyErrors, [lost]);
    assert.deepEqual(
      events.filter((event) => event.type.endsWith(':error')),
      [
        { type: 'run:error', shardId: 'shard-1', error: 'provision boom' },
        { type: 'run:error', shardId: 'shard-2', error: 'run string error' },
        { type: 'destroy:error', ...lost },
      ],
    );
  });

  it('records a destroy that throws something other than an Error as that value', async () => {
    const provider = fakeProvider({ destroy: () => Promise.reject('destroy string error') });
    const summary = await runShards({ shards: shards.slice(0, 1), provider, command: 'test' });
    assert.equal(summary.passed, 1);
    assert.equal(summary.destroyErrors[0]?.error, 'destroy string error');
  });

  it('handles no shards, and refuses a concurrency that is not a positive integer', async () => {
    const provider = fakeProvider();
    const empty = await runShards({ shards: [], provider, command: 'test' });
    assert.equal(empty.totalShards, 0);
    assert.deepEqual(empty.results, []);
    for (const concurrency of [0, -1, 1.5, Number.NaN]) {
      await assert.rejects(
        runShards({ shards, provider, command: 'test', concurrency }),
        new Error(`concurrency must be a positive integer, got ${concurrency}`),
      );
    }
  });
});
