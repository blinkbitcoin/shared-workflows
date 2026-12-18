import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  createLocalProvider,
  createNamespaceProvider,
  createProviderRegistry,
  defaultExec,
} from './index.mjs';

const SHARD = {
  index: 0,
  id: 'shard-1',
  slices: ['custodial/home'],
  flows: [{ path: 'custodial/home/home-001.yaml' }],
  weight: 1,
};

describe('provider registry & defaultExec', () => {
  it('registers, lists, gets, and throws for unknown providers', () => {
    const empty = createProviderRegistry();
    assert.deepEqual(empty.list(), []);
    assert.throws(() => empty.get('missing'), /\(none\)/);

    const reg = createProviderRegistry([{ name: 'beta' }]);
    reg.register({ name: 'alpha' });
    assert.deepEqual(reg.list(), ['alpha', 'beta']);
    assert.equal(reg.get('alpha').name, 'alpha');
    assert.throws(() => reg.get('gamma'), /alpha, beta/);
  });

  it('defaultExec returns exit code 0 on success and non-zero on failure', async () => {
    const ok = await defaultExec(process.execPath, ['-e', 'process.stdout.write("hi")']);
    assert.equal(ok.code, 0);
    assert.equal(ok.stdout, 'hi');

    const fail = await defaultExec(process.execPath, ['-e', 'process.exit(3)']);
    assert.equal(fail.code, 3);

    const missing = await defaultExec('definitely-not-a-real-binary-xyz', []);
    assert.equal(missing.code, 1);
  });
});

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
});

describe('createLocalProvider', () => {
  it('allocates device serials, returns them on destroy, and falls back to local slots', async () => {
    const envs = [];
    const exec = async (_shell, _args, opts) => {
      envs.push(opts.env);
      return { code: 0, stdout: 'ok', stderr: '' };
    };
    const provider = createLocalProvider({ exec, devices: ['emulator-5554'] });
    const d1 = await provider.provision({ shardId: 'shard-1', index: 0 });
    assert.equal(d1.id, 'emulator-5554');
    const r1 = await provider.run(d1, SHARD, 'echo hi');
    assert.equal(r1.passed, true);
    assert.equal(envs[0].ANDROID_SERIAL, 'emulator-5554');
    assert.equal(envs[0].SHARD_ID, 'shard-1');

    const d2 = await provider.provision({ shardId: 'shard-2', index: 1 });
    assert.equal(d2.id, 'local-1');
    await provider.run(d2, SHARD, 'echo hi');
    assert.equal(envs[1].ANDROID_SERIAL, undefined);

    await provider.destroy(d1);
    await provider.destroy(d2);
    const d3 = await provider.provision({ shardId: 'shard-3', index: 2 });
    assert.equal(d3.id, 'emulator-5554');

    const defaultLocal = createLocalProvider();
    const slot = await defaultLocal.provision({ shardId: 's0', index: 0 });
    assert.equal(slot.id, 'local-1');
  });
});
