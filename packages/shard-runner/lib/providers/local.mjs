import { defaultExec } from '../provider.mjs';

/**
 * Local parallel runner provider.
 * Allocates from a pool of local device serials (e.g. `['emulator-5554', 'emulator-5556']`)
 * or synthetic worker slots (`local-1`, `local-2`, ...) and runs each shard command with
 * `SHARD_ID`, `SHARD_INDEX`, `SHARD_SLICES`, `SHARD_FLOWS`, and optional `ANDROID_SERIAL`.
 */
export const createLocalProvider = (options = {}) => {
  const exec = options.exec ?? defaultExec;
  const shell = options.shell ?? 'bash';
  const available = [...(options.devices ?? [])];
  let nextSlot = 1;

  return {
    name: 'local',

    async provision(spec) {
      const device = available.shift() ?? null;
      const id = device ?? `local-${nextSlot++}`;
      return { id, provider: 'local', meta: { device, shardId: spec.shardId } };
    },

    async run(instance, shard, command) {
      const env = {
        ...process.env,
        SHARD_ID: shard.id,
        SHARD_INDEX: String(shard.index),
        SHARD_SLICES: shard.slices.join(','),
        SHARD_FLOWS: shard.flows.map((f) => f.path).join(' '),
        ...(instance.meta.device ? { ANDROID_SERIAL: instance.meta.device } : {}),
      };
      const res = await exec(shell, ['-lc', command], { env });
      return {
        shardId: shard.id,
        instanceId: instance.id,
        passed: res.code === 0,
        exitCode: res.code,
        stdout: res.stdout,
        stderr: res.stderr,
      };
    },

    async destroy(instance) {
      if (instance.meta.device) {
        available.push(instance.meta.device);
      }
    },
  };
};
