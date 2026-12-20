#!/usr/bin/env node
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { runShards } from '../lib/orchestrator.mjs';
import { createProviderRegistry } from '../lib/provider.mjs';
import { createLocalProvider } from '../lib/providers/local.mjs';
import { createNamespaceProvider } from '../lib/providers/namespace.mjs';
import { discoverFlows, planShards } from '../lib/sharding.mjs';

const csv = (value) =>
  value
    ? value
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean)
    : [];

export const USAGE = `Usage:
  shard-runner plan --flows <dir> [--by family|namespace|area|group] [--shards N] [--namespaces a,b] [--areas a,b] [--groups a,b] [--ids a,b]
  shard-runner run --provider <namespace|local> --flows <dir> --cmd <shell-cmd> [--by family|namespace|area|group] [--shards N] [--concurrency N] [--devices a,b] [--machine-type type] [--duration 60m]`;

export const main = async (argv, deps = {}) => {
  const stdout = deps.stdout ?? ((line) => process.stdout.write(`${line}\n`));
  const stderr = deps.stderr ?? ((line) => process.stderr.write(`${line}\n`));
  const [command, ...rest] = argv;

  if (!command || command === '--help' || command === '-h') {
    stdout(USAGE);
    return 0;
  }
  if (command !== 'plan' && command !== 'run') {
    stderr(`Unknown command "${command}".\n${USAGE}`);
    return 2;
  }

  const { values } = parseArgs({
    args: rest,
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
  });

  if (!values.flows) {
    stderr('Missing required option: --flows <dir>');
    return 2;
  }

  const discovered = (deps.discover ?? discoverFlows)(values.flows);
  const shardCount = Number(values.shards);
  const shards = planShards(discovered, {
    by: values.by,
    shards: shardCount,
    filter: {
      namespaces: csv(values.namespaces),
      areas: csv(values.areas),
      groups: csv(values.groups),
      ids: csv(values.ids),
    },
  });

  if (command === 'plan') {
    stdout(
      JSON.stringify(
        {
          by: values.by,
          totalFlows: shards.reduce((sum, s) => sum + s.flows.length, 0),
          shards: shards.map((s) => ({
            id: s.id,
            index: s.index,
            slices: s.slices,
            flowCount: s.flows.length,
            flows: s.flows.map((f) => f.path),
          })),
        },
        null,
        2,
      ),
    );
    return 0;
  }

  if (!values.cmd) {
    stderr('Missing required option: --cmd <shell-cmd>');
    return 2;
  }

  const registry =
    deps.registry ??
    createProviderRegistry([
      createLocalProvider({ devices: csv(values.devices) }),
      createNamespaceProvider({
        ...(values['machine-type'] ? { machineType: values['machine-type'] } : {}),
        ...(values.duration ? { duration: values.duration } : {}),
      }),
    ]);
  const provider = registry.get(values.provider);
  const concurrency = values.concurrency ? Number(values.concurrency) : shards.length || 1;
  const summary = await runShards({ shards, provider, command: values.cmd, concurrency });
  stdout(JSON.stringify(summary, null, 2));
  return summary.failed === 0 && summary.destroyErrors.length === 0 ? 0 : 1;
};

/* node:coverage disable */
// Run as a program through a link too: a package manager installs the program
// into node_modules/.bin as a link, and node loads the file it points at, so
// import.meta.url is the real path while argv[1] is the link. Compared as they
// were, `pnpm exec shard-runner` printed nothing and exited 0.
if (process.argv[1] && fileURLToPath(import.meta.url) === realpathSync(process.argv[1])) {
  main(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}
/* node:coverage enable */
