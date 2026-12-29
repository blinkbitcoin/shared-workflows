import { parseArgs } from 'node:util';
import { runShards } from '../orchestrator.mjs';
import { createProviderRegistry } from '../provider.mjs';
import { createLocalProvider } from '../providers/local.mjs';
import { createNamespaceProvider } from '../providers/namespace.mjs';
import { discoverFlows, planShards, } from '../sharding.mjs';
const PROCESS = {
    stdout: (line) => process.stdout.write(`${line}\n`),
    stderr: (line) => process.stderr.write(`${line}\n`),
    discover: discoverFlows,
};
export const USAGE = `Usage:
  shard-runner plan --flows <dir> [--by family|namespace|area|group] [--shards N] [--namespaces a,b] [--areas a,b] [--groups a,b] [--ids a,b]
  shard-runner run --provider <namespace|local> --flows <dir> --cmd <shell-cmd> [--by family|namespace|area|group] [--shards N] [--concurrency N] [--devices a,b] [--machine-type type] [--duration 60m]`;
const parseOptions = (args) => parseArgs({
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
const csv = (value = '') => value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
const planOf = (flows, options) => planShards(flows, {
    // Whatever was typed: sliceKeyOf refuses a dimension it does not know.
    by: options.by,
    shards: Number(options.shards),
    filter: {
        namespaces: csv(options.namespaces),
        areas: csv(options.areas),
        groups: csv(options.groups),
        ids: csv(options.ids),
    },
});
const describePlan = (by, shards) => ({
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
const defaultRegistry = (options) => {
    const { 'machine-type': machineType, duration } = options;
    return createProviderRegistry([
        createLocalProvider({ devices: csv(options.devices) }),
        createNamespaceProvider({
            ...(machineType ? { machineType } : {}),
            ...(duration ? { duration } : {}),
        }),
    ]);
};
const json = (value) => JSON.stringify(value, null, 2);
const plan = ({ by }, shards, { stdout }) => {
    stdout(json(describePlan(by, shards)));
    return 0;
};
const run = async (options, shards, { stdout, stderr, registry }) => {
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
const COMMANDS = new Map([
    ['plan', plan],
    ['run', run],
]);
/** The whole program: the exit code for the arguments after `shard-runner`. */
export const runCli = async (argv, deps = {}) => {
    const io = { ...PROCESS, ...deps };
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
