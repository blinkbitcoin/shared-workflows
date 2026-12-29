import type { ExecResult, RunnerInstance, RunnerProvider } from '../src/provider.mts';
import type { DiscoveredFlow, Shard } from '../src/sharding.mts';

/** A flow of `<namespace>/<area>/<id>.yaml`. */
export const flowAt = (path: string, group = 'g1'): DiscoveredFlow => {
  const [namespace = '', area = '', file = ''] = path.split('/');
  return { path, id: file.replace('.yaml', ''), namespace, area, group, tags: [] };
};

export const shardOf = (index: number, paths: readonly string[] = []): Shard => {
  const flows = paths.map((path) => flowAt(path));
  const slices = [...new Set(flows.map(({ namespace, area }) => `${namespace}/${area}`))];
  return { index, id: `shard-${index + 1}`, slices, flows, weight: flows.length };
};

export const execResult = (given: Partial<ExecResult> = {}): ExecResult => ({
  code: 0,
  stdout: '',
  stderr: '',
  ...given,
});

export const instanceOf = (id: string, meta: RunnerInstance['meta'] = {}): RunnerInstance => ({
  id,
  provider: 'fake',
  meta,
});

/** A provider whose shards all pass, but for what a test puts in its place. */
export const fakeProvider = (given: Partial<RunnerProvider> = {}): RunnerProvider => ({
  name: 'fake',
  provision: async ({ shardId }) => instanceOf(`inst-${shardId}`),
  run: async (instance, shard) => ({
    shardId: shard.id,
    instanceId: instance.id,
    passed: true,
    exitCode: 0,
    stdout: '',
    stderr: '',
  }),
  destroy: async () => {},
  ...given,
});
