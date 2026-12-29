# `@blinkbitcoin/shard-runner`

Pluggable on-demand E2E runner toolbox for sharding compiled user-story flows (e.g. from `@blinkbitcoin/story-contract`) by **namespace**, **area**, **group**, or **family** (`<namespace>/<area>`) and running them in parallel across cloud or local runners.

## Providers
- **`namespace`** (`lib/providers/namespace.mjs`): Ephemeral cloud devboxes via Namespace.so (`nsc create` / `nsc ssh` / `nsc destroy`).
- **`local`** (`lib/providers/local.mjs`): Parallel local workers/emulators (`ANDROID_SERIAL` pool or numbered slots).
- **Custom providers:** Register any `{ name, provision, run, destroy }` adapter via `createProviderRegistry`.

## CLI
```bash
# Plan 8 balanced shards sliced by family (<namespace>/<area>)
shard-runner plan --flows .maestro/stories --by family --shards 8

# Run custodial + non-custodial home/settings shards on Namespace.so
shard-runner run --provider namespace --flows .maestro/stories --by family --namespaces custodial,non-custodial --areas home,settings --shards 4 --cmd "./run-shard.sh"
```

`--cmd` runs once per shard and picks its flows from `SHARD_FLOWS` (paths under `--flows`,
separated by spaces); `SHARD_ID`, `SHARD_INDEX` and `SHARD_SLICES` name the shard. The `local`
provider also sets `ANDROID_SERIAL` for a device given with `--devices`. The `namespace`
provider creates an empty instance and copies nothing to it, so the command there has to fetch
the code itself.
