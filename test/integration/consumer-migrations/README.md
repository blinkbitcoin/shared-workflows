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

Delete a patch when the template's main carries its changes.
