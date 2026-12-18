import { defaultExec } from '../provider.mjs';

/**
 * Namespace.so (`nsc`) on-demand runner provider.
 * Provisions ephemeral cloud instances via `nsc create`, executes shard commands over
 * `nsc ssh`, and always tears down via `nsc destroy`.
 */
export const createNamespaceProvider = (options = {}) => {
  const exec = options.exec ?? defaultExec;
  const bin = options.bin ?? 'nsc';
  const machineType = options.machineType ?? 'linux/amd64:8x16';
  const duration = options.duration ?? '60m';
  const purposePrefix = options.purposePrefix ?? 'e2e-shard';
  const extraCreateArgs = options.createArgs ?? [];

  return {
    name: 'namespace',

    async provision(spec) {
      const purpose = `${purposePrefix}-${spec.shardId}`;
      const args = [
        'create',
        '--machine_type',
        spec.machineType ?? machineType,
        '--duration',
        spec.duration ?? duration,
        '--purpose',
        purpose,
        '--output',
        'json',
        ...extraCreateArgs,
      ];
      const res = await exec(bin, args);
      if (res.code !== 0) {
        throw new Error(`nsc create failed (${res.code}): ${res.stderr.trim() || res.stdout.trim()}`);
      }
      let parsed;
      try {
        parsed = JSON.parse(res.stdout);
      } catch {
        throw new Error(`nsc create returned invalid JSON: ${res.stdout.trim()}`);
      }
      const instanceId = parsed.instance_id ?? parsed.instanceId ?? parsed.id;
      if (!instanceId) {
        throw new Error(`nsc create JSON missing instance_id: ${res.stdout.trim()}`);
      }
      return { id: String(instanceId), provider: 'namespace', meta: { purpose } };
    },

    async run(instance, shard, command) {
      const envPrefix = [
        `SHARD_ID=${shard.id}`,
        `SHARD_INDEX=${shard.index}`,
        `SHARD_SLICES=${JSON.stringify(shard.slices.join(','))}`,
        `SHARD_FLOWS=${JSON.stringify(shard.flows.map((f) => f.path).join(' '))}`,
      ].join(' ');
      const remoteCmd = `${envPrefix} ${command}`;
      const res = await exec(bin, ['ssh', instance.id, '--', 'bash', '-lc', remoteCmd]);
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
      const res = await exec(bin, ['destroy', instance.id]);
      if (res.code !== 0) {
        throw new Error(
          `nsc destroy ${instance.id} failed (${res.code}): ${res.stderr.trim() || res.stdout.trim()}`,
        );
      }
    },
  };
};
