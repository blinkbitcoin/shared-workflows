// lib/providers/namespace.mjs: shards on Namespace.so machines, through nsc.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createNamespaceProvider } from './lib/providers/namespace.mjs';

const SHARD = {
  index: 0,
  id: 'shard-1',
  slices: ['custodial/home'],
  flows: [{ path: 'custodial/home/home-001.yaml' }],
  weight: 1,
};

describe('createNamespaceProvider', () => {
  it('provisions, runs via nsc ssh, and destroys cleanly', async () => {
    const calls = [];
    const exec = async (cmd, args) => {
      calls.push([cmd, args]);
      if (args[0] === 'create') return { code: 0, stdout: '{"instance_id":"inst-42"}', stderr: '' };
      if (args[0] === 'ssh') return { code: 0, stdout: 'green', stderr: '' };
      return { code: 0, stdout: '', stderr: '' };
    };
    const provider = createNamespaceProvider({ exec, createArgs: ['--tag', 'ci'] });
    const inst = await provider.provision({ shardId: 'shard-1', index: 0 });
    assert.equal(inst.id, 'inst-42');
    assert.equal(inst.provider, 'namespace');

    const res = await provider.run(inst, SHARD, 'pnpm stories:run');
    assert.equal(res.passed, true);
    assert.equal(res.stdout, 'green');
    assert.equal(calls[1][1][0], 'ssh');
    assert.equal(calls[1][1][1], 'inst-42');

    await provider.destroy(inst);
    assert.deepEqual(calls[2], ['nsc', ['destroy', 'inst-42']]);
  });

  it('supports instanceId / id JSON shapes and surfaces create/destroy errors', async () => {
    const p1 = createNamespaceProvider({
      exec: async () => ({ code: 0, stdout: '{"instanceId":"i1"}', stderr: '' }),
    });
    assert.equal((await p1.provision({ shardId: 's1', index: 0 })).id, 'i1');

    const p2 = createNamespaceProvider({
      exec: async () => ({ code: 0, stdout: '{"id":"i2"}', stderr: '' }),
    });
    assert.equal((await p2.provision({ shardId: 's1', index: 0 })).id, 'i2');

    const failCreate = createNamespaceProvider({
      exec: async () => ({ code: 1, stdout: '', stderr: 'quota exceeded' }),
    });
    await assert.rejects(() => failCreate.provision({ shardId: 's1', index: 0 }), /quota exceeded/);

    const failCreateStdout = createNamespaceProvider({
      exec: async () => ({ code: 1, stdout: 'bad', stderr: '' }),
    });
    await assert.rejects(() => failCreateStdout.provision({ shardId: 's1', index: 0 }), /bad/);

    const badJson = createNamespaceProvider({
      exec: async () => ({ code: 0, stdout: 'not json', stderr: '' }),
    });
    await assert.rejects(() => badJson.provision({ shardId: 's1', index: 0 }), /invalid JSON/);

    const missingId = createNamespaceProvider({
      exec: async () => ({ code: 0, stdout: '{}', stderr: '' }),
    });
    await assert.rejects(() => missingId.provision({ shardId: 's1', index: 0 }), /missing instance_id/);

    const failDestroy = createNamespaceProvider({
      exec: async () => ({ code: 1, stdout: '', stderr: 'not found' }),
    });
    await assert.rejects(() => failDestroy.destroy({ id: 'i1' }), /not found/);

    const failDestroyStdout = createNamespaceProvider({
      exec: async () => ({ code: 1, stdout: 'err', stderr: '' }),
    });
    await assert.rejects(() => failDestroyStdout.destroy({ id: 'i1' }), /err/);
  });

  it('without an exec runs the real binary, and a missing one fails provision naming nsc create', async () => {
    const provider = createNamespaceProvider({ bin: 'shard-runner-test-no-such-nsc' });
    await assert.rejects(() => provider.provision({ shardId: 'shard-1', index: 0 }), /^Error: nsc create failed \(1\)/);
  });
});
