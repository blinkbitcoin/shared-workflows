# `@blinkbitcoin/shard-runner`

Pluggable on-demand E2E runner toolbox for sharding compiled user-story flows (e.g. from `@blinkbitcoin/story-contract`) by **namespace**, **area**, **group**, or **family** (`<namespace>/<area>`) and running them in parallel across cloud or local runners.

## Providers

- **`namespace`** (`src/providers/namespace.mts`): Ephemeral cloud devboxes via Namespace.so (`nsc create` / `nsc ssh` / `nsc destroy`).
- **`local`** (`src/providers/local.mts`): Parallel local workers/emulators (`ANDROID_SERIAL` pool or numbered slots).
- **Custom providers:** Register any `{ name, provision, run, destroy }` adapter (the `RunnerProvider` type) via `createProviderRegistry`.

## CLI

```bash
# Plan 8 balanced shards sliced by family (<namespace>/<area>)
shard-runner plan --flows .maestro/stories --by family --shards 8

# Run custodial + non-custodial home/settings shards on Namespace.so
shard-runner run --provider namespace --flows .maestro/stories --by family --namespaces custodial,non-custodial --areas home,settings --shards 4 --cmd "./run-shard.sh"
```

`--cmd` is a shell command, of one part or several (`cd app && ./run-shard.sh`). It runs once per
shard and picks its flows from `SHARD_FLOWS` (paths under `--flows`, separated by spaces); `SHARD_ID`, `SHARD_INDEX` and `SHARD_SLICES` name the shard. The `local`
provider also sets `ANDROID_SERIAL` for a device given with `--devices`. The `namespace`
provider creates an empty instance and copies nothing to it, so the command there has to fetch
the code itself.

## From code

```ts
import {
  createProviderRegistry,
  discoverFlows,
  planShards,
  type RunnerProvider,
  runShards,
} from '@blinkbitcoin/shard-runner';

const own: RunnerProvider = {
  name: 'own',
  provision: async ({ shardId }) => ({ id: shardId, provider: 'own', meta: {} }),
  run: async (instance, shard, command) => {
    // Run the command where the instance is, for shard.flows.
    return {
      shardId: shard.id,
      instanceId: instance.id,
      passed: true,
      exitCode: 0,
      stdout: '',
      stderr: '',
    };
  },
  destroy: async () => {},
};

const summary = await runShards({
  shards: planShards(discoverFlows('.maestro/stories'), { by: 'family', shards: 8 }),
  provider: createProviderRegistry([own]).get('own'),
  command: './run-shard.sh',
});
```

`planShards` also takes `weights`, how long each flow takes against the others by its path, so
that shards are balanced by time and not by the number of flows.

## Develop

In this repository, in `packages/shard-runner`. The program and the package's exports run the
committed `dist/`, so run `pnpm build` after changing `src/`.

| Script           | What it runs                                                                           |
| ---------------- | -------------------------------------------------------------------------------------- |
| `pnpm test`      | `test/unit` and `test/e2e`, failing under 100% coverage of `src/`                      |
| `pnpm lint`      | Biome (format, lint, imports), then oxlint (complexity and size)                       |
| `pnpm typecheck` | `tsc` with `erasableSyntaxOnly`, so Node can strip every file                          |
| `pnpm check`     | all of the above; `make test-shard-runner` runs it                                     |
| `pnpm build`     | `dist/`, the JavaScript and its types, compiled from `src/`; commit it with the change |

`dist/` is committed, so that an app can install the package from a commit of this repository:
nothing builds it there, and Node runs no TypeScript under `node_modules`. `pnpm test` builds
the package again and fails when `dist/` is anything else, and `.gitattributes` marks it as
generated, so GitHub folds it in a pull request.
