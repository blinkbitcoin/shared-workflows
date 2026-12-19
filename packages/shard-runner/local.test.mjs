// lib/providers/local.mjs: shards on this machine's emulators.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createLocalProvider } from './lib/providers/local.mjs';

const SHARD = {
  index: 0,
  id: 'shard-1',
  slices: ['custodial/home'],
  flows: [{ path: 'custodial/home/home-001.yaml' }],
  weight: 1,
};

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
