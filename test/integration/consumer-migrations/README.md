# Consumer migrations

Patches that `scripts/integration/consumer.sh` applies to the template checkout
before it pins `@blinkbitcoin/app-tooling` to the snapshot, in name order, with
`git apply --index`. A patch that does not apply fails the step.

`0001-take-app-tooling-platform-versions.patch` makes the template (at the commit
`test/integration/consumer.json` names) take this repository's app-tooling:
`sync-tooling`, which the pin program now runs, asks for the platform versions
preset in `app.config.ts`, a `tsconfig.json` without `baseUrl` and with `./src/*`
paths (TypeScript 7), `expo-build-properties` as a dependency, and two
`trustPolicyExclude` entries for Expo's unattested SDK 57 backports.

`0002-test-init-against-biome-formatted-markdown.patch` brings the template's
`scripts/init.test.mjs` in line with the Biome preset, which formats Markdown and
YAML (Biome 2.6). `init` ends with `biome format --write .`, so every Markdown
table it leaves is padded to its widest cell. The test now formats the
template's own file with the same Biome before it compares, and reads a table
row by its cells (`unpadded`), so each assertion still pins the same text. It
also moves the two `app.config.ts` assertions two spaces in, under the
`withPlatformVersions(...)` wrapper 0001 adds. The template must make the same
change to its test when it adopts this tooling, and run `biome format --write .`
over its own Markdown and YAML, which `biome check` otherwise fails on.

Delete a patch when the template's main carries its changes.
