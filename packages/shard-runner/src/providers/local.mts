import {
  defaultExec,
  type ExecFn,
  type RunnerInstance,
  type RunnerProvider,
  shardResult,
} from '../provider.mts';

export type LocalProviderOptions = {
  readonly exec?: ExecFn;
  readonly shell?: string;
  readonly devices?: readonly string[];
};

/** The device serial an instance holds; a numbered slot holds none. */
const deviceOf = ({ meta }: RunnerInstance): string | null =>
  typeof meta.device === 'string' ? meta.device : null;

/**
 * Local parallel runner provider.
 * Allocates from a pool of local device serials (e.g. `['emulator-5554', 'emulator-5556']`)
 * or synthetic worker slots (`local-1`, `local-2`, ...) and runs each shard command with
 * `SHARD_ID`, `SHARD_INDEX`, `SHARD_SLICES`, `SHARD_FLOWS`, and optional `ANDROID_SERIAL`.
 */
export const createLocalProvider = (options: LocalProviderOptions = {}): RunnerProvider => {
  const { exec = defaultExec, shell = 'bash', devices = [] } = options;
  const available = [...devices];
  let nextSlot = 1;

  return {
    name: 'local',

    async provision(spec) {
      const device = available.shift() ?? null;
      const id = device ?? `local-${nextSlot++}`;
      return { id, provider: 'local', meta: { device, shardId: spec.shardId } };
    },

    async run(instance, shard, command) {
      const device = deviceOf(instance);
      const env = {
        ...process.env,
        SHARD_ID: shard.id,
        SHARD_INDEX: String(shard.index),
        SHARD_SLICES: shard.slices.join(','),
        SHARD_FLOWS: shard.flows.map((flow) => flow.path).join(' '),
        ...(device === null ? {} : { ANDROID_SERIAL: device }),
      };
      return shardResult(instance, shard, await exec(shell, ['-lc', command], { env }));
    },

    async destroy(instance) {
      const device = deviceOf(instance);
      if (device !== null) available.push(device);
    },
  };
};
