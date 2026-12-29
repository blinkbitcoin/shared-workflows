import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { ExecOptions } from '../../src/provider.mts';
import { createLocalProvider } from '../../src/providers/local.mts';
import { execResult, shardOf } from '../support.mts';

const SHARD = shardOf(0, ['custodial/home/home-001.yaml', 'custodial/send/send-001.yaml']);

describe('createLocalProvider', () => {
  it('hands out the devices, then numbered slots, and takes a device back on destroy', async () => {
    const provider = createLocalProvider({ devices: ['emulator-5554'] });
    const next = (index: number) => provider.provision({ shardId: `shard-${index + 1}`, index });
    const device = await next(0);
    assert.deepEqual(device, {
      id: 'emulator-5554',
      provider: 'local',
      meta: { device: 'emulator-5554', shardId: 'shard-1' },
    });
    const slot = await next(1);
    assert.equal(slot.id, 'local-1');
    await provider.destroy(slot);
    await provider.destroy(device);
    assert.equal((await next(2)).id, 'emulator-5554');
    assert.equal((await next(3)).id, 'local-2');
  });

  it('runs the command in a login shell, with the shard and its device in the environment', async () => {
    const calls: [string, readonly string[], ExecOptions | undefined][] = [];
    const provider = createLocalProvider({
      shell: 'zsh',
      devices: ['emulator-5554'],
      exec: async (...call) => {
        calls.push([call[0], call[1], call[2]]);
        return execResult({ code: 4, stdout: 'out', stderr: 'err' });
      },
    });
    const device = await provider.provision({ shardId: 'shard-1', index: 0 });
    assert.deepEqual(await provider.run(device, SHARD, 'run it'), {
      shardId: 'shard-1',
      instanceId: 'emulator-5554',
      passed: false,
      exitCode: 4,
      stdout: 'out',
      stderr: 'err',
    });
    const slot = await provider.provision({ shardId: 'shard-2', index: 1 });
    await provider.run(slot, SHARD, 'run it');

    const shard = {
      SHARD_ID: 'shard-1',
      SHARD_INDEX: '0',
      SHARD_SLICES: 'custodial/home,custodial/send',
      SHARD_FLOWS: 'custodial/home/home-001.yaml custodial/send/send-001.yaml',
    };
    const command = ['zsh', ['-lc', 'run it']];
    const env = { ...process.env, ...shard };
    assert.deepEqual(calls, [
      [...command, { env: { ...env, ANDROID_SERIAL: 'emulator-5554' } }],
      [...command, { env }],
    ]);
  });

  it('without options runs the real shell', async () => {
    const provider = createLocalProvider();
    const slot = await provider.provision({ shardId: 'shard-1', index: 0 });
    const result = await provider.run(slot, SHARD, 'echo "$SHARD_ID: $SHARD_FLOWS"');
    assert.equal(result.passed, true);
    assert.match(result.stdout, /^shard-1: custodial\/home\/home-001\.yaml custodial\/send/m);
  });
});
