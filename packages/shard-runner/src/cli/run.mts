import { parseArgs } from 'node:util';
import { runShards } from '../orchestrator.mts';
import { createProviderRegistry, type ProviderRegistry } from '../provider.mts';
import { createLocalProvider } from '../providers/local.mts';
import { createNamespaceProvider } from '../providers/namespace.mts';
import {
  type DiscoveredFlow,
  discoverFlows,
  planShards,
  type Shard,
  type SliceBy,
} from '../sharding.mts';

/** The program's terminal, the reader of a flows directory, and the providers (default: ours). */
type Io = {
  readonly stdout: (line: string) => void;
  readonly stderr: (line: string) => void;
  readonly discover: (flowsDir: string) => DiscoveredFlow[];
  readonly registry?: ProviderRegistry;
};

/** What a test puts in place of the real ones. */
export type Dependencies = Partial<Io>;

const PROCESS: Io = {
  stdout: (line) => process.stdout.write(`${line}\n`),
  stderr: (line) => process.stderr.write(`${line}\n`),
  discover: discoverFlows,
};

export const USAGE = `Usage:
  shard-runner plan --flows <dir> [--by family|namespace|area|group] [--shards N] [--namespaces a,b] [--areas a,b] [--groups a,b] [--ids a,b]
  shard-runner run --provider <namespace|local> --flows <dir> --cmd <shell-cmd> [--by family|namespace|area|group] [--shards N] [--concurrency N] [--devices a,b] [--machine-type type] [--duration 60m]`;

const parseOptions = (args: string[]) =>
  parseArgs({
    args,
    options: {
      flows: { type: 'string' },
      by: { type: 'string', default: 'family' },
      shards: { type: 'string', default: '4' },
      concurrency: { type: 'string' },
      provider: { type: 'string', default: 'local' },
      cmd: { type: 'string' },
      namespaces: { type: 'string' },
      areas: { type: 'string' },
      groups: { type: 'string' },
      ids: { type: 'string' },
      devices: { type: 'string' },
      'machine-type': { type: 'string' },
      duration: { type: 'string' },
    },
  }).values;

type Options = ReturnType<typeof parseOptions>;

const csv = (value = ''): string[] =>
  value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);

const planOf = (flows: readonly DiscoveredFlow[], options: Options): Shard[] =>
  planShards(flows, {
    // Whatever was typed: sliceKeyOf refuses a dimension it does not know.
    by: options.by as SliceBy,
    shards: Number(options.shards),
    filter: {
      namespaces: csv(options.namespaces),
      areas: csv(options.areas),
      groups: csv(options.groups),
      ids: csv(options.ids),
    },
  });

const describePlan = (by: string, shards: readonly Shard[]) => ({
  by,
  totalFlows: shards.reduce((sum, shard) => sum + shard.flows.length, 0),
  shards: shards.map(({ id, index, slices, flows }) => ({
    id,
    index,
    slices,
    flowCount: flows.length,
    flows: flows.map((flow) => flow.path),
  })),
});

const defaultRegistry = (options: Options): ProviderRegistry => {
  const { 'machine-type': machineType, duration } = options;
  return createProviderRegistry([
    createLocalProvider({ devices: csv(options.devices) }),
    createNamespaceProvider({
      ...(machineType ? { machineType } : {}),
      ...(duration ? { duration } : {}),
    }),
  ]);
};

const json = (value: unknown): string => JSON.stringify(value, null, 2);

type Command = (options: Options, shards: readonly Shard[], deps: Io) => number | Promise<number>;

const plan: Command = ({ by }, shards, { stdout }) => {
  stdout(json(describePlan(by, shards)));
  return 0;
};

const run: Command = async (options, shards, { stdout, stderr, registry }) => {
  if (!options.cmd) {
    stderr('Missing required option: --cmd <shell-cmd>');
    return 2;
  }
  const summary = await runShards({
    shards,
    provider: (registry ?? defaultRegistry(options)).get(options.provider),
    command: options.cmd,
    ...(options.concurrency ? { concurrency: Number(options.concurrency) } : {}),
  });
  stdout(json(summary));
  return summary.failed === 0 && summary.destroyErrors.length === 0 ? 0 : 1;
};

const COMMANDS = new Map<string, Command>([
  ['plan', plan],
  ['run', run],
]);

/** The whole program: the exit code for the arguments after `shard-runner`. */
export const runCli = async (argv: readonly string[], deps: Dependencies = {}): Promise<number> => {
  const io: Io = { ...PROCESS, ...deps };
  const [name, ...rest] = argv;
  if (!name || name === '--help' || name === '-h') {
    io.stdout(USAGE);
    return 0;
  }
  const command = COMMANDS.get(name);
  if (!command) {
    io.stderr(`Unknown command "${name}".\n${USAGE}`);
    return 2;
  }
  const options = parseOptions(rest);
  if (!options.flows) {
    io.stderr('Missing required option: --flows <dir>');
    return 2;
  }
  return command(options, planOf(io.discover(options.flows), options), io);
};
