import {
  defaultExec,
  type ExecFn,
  type ExecResult,
  type RunnerProvider,
  shardResult,
} from '../provider.mts';
import type { Shard } from '../sharding.mts';

export type NamespaceProviderOptions = {
  readonly exec?: ExecFn;
  readonly bin?: string;
  readonly machineType?: string;
  readonly duration?: string;
  readonly purposePrefix?: string;
  readonly createArgs?: readonly string[];
};

const outputOf = ({ stdout, stderr }: ExecResult): string => stderr.trim() || stdout.trim();

/** The id in what `nsc create --output json` printed, under whichever name it has. */
const instanceIdOf = (stdout: string): string => {
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    throw new Error(`nsc create returned invalid JSON: ${stdout.trim()}`);
  }
  const id = parsed.instance_id ?? parsed.instanceId ?? parsed.id;
  if (!id) throw new Error(`nsc create JSON missing instance_id: ${stdout.trim()}`);
  return String(id);
};

const variablesOf = ({ id, index, slices, flows }: Shard): string =>
  [
    `SHARD_ID=${id}`,
    `SHARD_INDEX=${index}`,
    `SHARD_SLICES=${JSON.stringify(slices.join(','))}`,
    `SHARD_FLOWS=${JSON.stringify(flows.map((flow) => flow.path).join(' '))}`,
  ].join(' ');

/**
 * Namespace.so (`nsc`) on-demand runner provider.
 * Provisions ephemeral cloud instances via `nsc create`, executes shard commands over
 * `nsc ssh`, and always tears down via `nsc destroy`.
 */
export const createNamespaceProvider = (options: NamespaceProviderOptions = {}): RunnerProvider => {
  const {
    exec = defaultExec,
    bin = 'nsc',
    machineType = 'linux/amd64:8x16',
    duration = '60m',
    purposePrefix = 'e2e-shard',
    createArgs = [],
  } = options;

  return {
    name: 'namespace',

    async provision(spec) {
      const purpose = `${purposePrefix}-${spec.shardId}`;
      const machine = ['--machine_type', spec.machineType ?? machineType];
      const lifetime = ['--duration', spec.duration ?? duration];
      const labels = ['--purpose', purpose, '--output', 'json', ...createArgs];
      const result = await exec(bin, ['create', ...machine, ...lifetime, ...labels]);
      if (result.code !== 0) {
        throw new Error(`nsc create failed (${result.code}): ${outputOf(result)}`);
      }
      return { id: instanceIdOf(result.stdout), provider: 'namespace', meta: { purpose } };
    },

    async run(instance, shard, command) {
      const remote = ['ssh', instance.id, '--', 'bash', '-lc', `${variablesOf(shard)} ${command}`];
      return shardResult(instance, shard, await exec(bin, remote));
    },

    async destroy(instance) {
      const result = await exec(bin, ['destroy', instance.id]);
      if (result.code !== 0) {
        throw new Error(`nsc destroy ${instance.id} failed (${result.code}): ${outputOf(result)}`);
      }
    },
  };
};
