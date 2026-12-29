# Consumer migrations

Patches that `scripts/integration/consumer.sh` applies to the template checkout
before it pins `@blinkbitcoin/app-tooling` to the snapshot, in name order, with
`git apply --index`. A patch that does not apply fails the step.

They take the template at the commit `test/integration/consumer.json` names
(3ca933f, Expo SDK 57) to the template's adoption branch,
`feat/adopt-app-tooling-next` at 4784bb8: Expo SDK 58.1.2 and React Native 0.88.2,
the advisories accounted for, Markdown and YAML formatted with the Biome preset,
and the tests, anchors and configuration that go with it. They leave out what
the pin step itself does, so the harness still tests it:

- the template's 2c88079, which links `@blinkbitcoin/app-tooling` to a local
  checkout (the pin step points it at the snapshot instead);
- everything `sync-tooling` writes, which the pin program runs: the
  devDependencies it pins, adds or drops (Biome, commitlint, Playwright, Testing
  Library, Jest, knip, lefthook, expo-doctor, oxlint, eslint-plugin-expo,
  `@typescript/native`, and ESLint with its config and `globals`), the lint
  scripts, `eslint.config.mjs`'s removal, `ci-dependency-age.yml` and the
  `.mise.toml` block between `# app-tooling:start` and `# app-tooling:end`, and
  the template's c98bdee, a `sync-tooling` run.

`package.json` keeps each of those devDependencies at the range the template
had before 2c88079 (its fec8903), and `pnpm-lock.yaml` is the template's
829d6ec lockfile relocked (`pnpm install --lockfile-only`) for that
`package.json`. `oxlint.config.mts` is in the patches: `sync-tooling` creates it
only when it is missing, and the template's copy carries its own ignores.

Each of 0001-0005 holds its own set of paths, so those five apply in any
order; together they are the template's 829d6ec less the above. Measured by
applying them to 3ca933f, then linking the package and running `sync-tooling`,
as the pin step does: the tree matches 829d6ec apart from the link's path in `package.json` and
`pnpm-lock.yaml`'s importer, and eslint-plugin-expo's `@typescript-eslint`
packages (8.74.0 where the template locked 8.69.0, with minimatch 11.0.10 and
`@isaacs/nonrecursive-glob-match` 1.1.0 under them, and `@typescript/native` as
an optional peer): the patched lockfile cannot hold a package the patched
`package.json` does not name, so `sync-tooling` resolves eslint-plugin-expo's
dependencies afresh. `biome format .` (2.6.9) is clean and
`pnpm audit --audit-level high` exits 0 over the result.

0006 is the branch's one later commit, `git diff 829d6ec 150fb20`, and applies
after the five, since it touches paths 0001, 0003 and 0005 also hold. With it
the set is 150fb20 less the same part: applied in name order to 3ca933f, the
tree differs from 150fb20 exactly as the five alone differ from 829d6ec, and
every path 0006 touches matches 150fb20.

0007 is the template's d945e08, `git diff 150fb20 d945e08`, a commit on the
adoption branch after 150fb20, and applies after 0006, since `docs/ota.md` and
the release callers are in 0005 and 0006 too. Applied in name order to
3ca933f, every path it touches matches d945e08.

0008 is the template's 8313b57, `git diff d945e08 8313b57` less the pin step's
part, a commit on the adoption branch after d945e08: Expo SDK 58.1.1 with its
bundled `@expo/metro-runtime`, `expo-dev-client` and `expo-router` patch
releases, and `@expo/fingerprint` 0.22. The commit's `@playwright/test` 1.65.2
is left out, because `sync-tooling` pins it; the patched `package.json` keeps
the `^1.65.0` range, and `pnpm-lock.yaml` is the lockfile of 0001-0007 relocked
(`pnpm install --lockfile-only --ignore-scripts`) for the five changed ranges,
so it resolves Playwright by that range. It applies after 0007, since the
`package.json` and lockfile it edits are in 0001 too.

0009 is the template's 6f1a83f, `git diff 8313b57 6f1a83f` less the pin step's
part, a commit on the adoption branch after 8313b57: cross-spawn 7.1.2, which
fixes GHSA-ghv9-86vm-4v8m, so the advisory's acceptance leaves
`pnpm-workspace.yaml`, `osv-scanner.toml` and `docs/security.md`. The commit's
commitlint 21.3.0, knip 6.49.0 and oxlint 1.96.0 are left out, because
`sync-tooling` pins them; `pnpm-lock.yaml` is the lockfile of 0001-0008
relocked (`pnpm update --depth 100 cross-spawn --lockfile-only
--ignore-scripts`), which moves cross-spawn alone. It applies after 0008, since
the lockfile is in 0001 and 0008 and the other three paths are in 0002. Applied
in name order to 3ca933f, those three match 6f1a83f.

0010 is the template's 4b7dd66, `git diff 6f1a83f 4b7dd66`, a commit on the
adoption branch after 6f1a83f: the production caller keeps `pages: write` and
`id-token: write` outside the `init:web` markers, since GitHub checks a called
job's permissions before the run starts, even with `web` off, with the init and
release-workflow tests and the two docs that said otherwise. None of it is the
pin step's. It applies after 0009, since `cd-production.yml` is in 0006 and 0007
and the docs and tests are in 0004 and 0005. Applied in name order to 3ca933f,
every path it touches matches 4b7dd66.

0011 is the template's 4784bb8, `git diff 64122cd 4784bb8` less the pin step's
part, a commit on the adoption branch after 4b7dd66 and its pin commit 64122cd
(which is all the pin step's): Expo SDK 58.1.2, the latest, with its bundled
`@expo/metro-runtime` 58.0.19, `expo-router` 58.0.35, `expo-secure-store`
58.0.4 and `expo-status-bar` 58.0.6 patch releases, and React Native 0.88.2.
`pnpm-lock.yaml` is the lockfile of 0001-0010 relocked (`pnpm install
--lockfile-only --ignore-scripts`) for the six changed ranges. It applies after
0010, since the `package.json` and lockfile it edits are in 0001, 0008 and
0009. Applied in name order to 3ca933f, `package.json` matches 4784bb8 apart
from the pin step's lines.

0012 is the template's d308ead, `git diff 760e2e1 d308ead`, a commit on the
adoption branch after 4784bb8 and its pin commit 760e2e1 (which is all the pin
step's): `oxlint.config.mts` names `AppText` among the accessible-name rule's
text components, so the label inside `Button`'s `AppText` names the control.
Without it the rule app-tooling added in December 2026 fails the `check`
scenario's lint on `src/components/Button.tsx`. It applies after 0003, which
creates the file. Applied in name order to 3ca933f, `oxlint.config.mts`
matches d308ead.

0013 is not yet a template commit: `scripts/e2e/maestro.test.mjs`'s `pnpm`
shim runs the package's `ports` program by its name, `node_modules/.bin/ports`,
instead of the file `node_modules/@blinkbitcoin/app-tooling/bin/ports.mjs`,
which the package moved to `dist/bin/` when it started building from `src/`.
Without it the `test-unit` scenario's script tests fail on a module not found.
It applies after 0004, which holds `scripts/`. The template takes the same
change, and then this patch goes.

| Patch | Paths | Stands in for the template's |
| --- | --- | --- |
| `0001-move-to-expo-sdk-58-and-its-dependencies.patch` | `package.json`, `pnpm-lock.yaml`, `app.config.ts`, `tsconfig.json`, `src/` | 671418f and 9309cf9 (dependency upgrades), 3758449 (the platform versions preset, `expo-build-properties`, TypeScript 7's `paths`), 235a95e (ws and terser), 5ed13b2 (Expo SDK 58, React Native 0.88 and the source and tests it changes), 53c6400 (metro-config 0.88.1, expo-dev-client 58.0.21), 829d6ec (GraphQL codegen and yoga), and the `src/` parts of fec8903 and c977735 |
| `0002-account-for-the-advisories.patch` | `pnpm-workspace.yaml`, `osv-scanner.toml`, `docs/security.md` | 671418f, 3758449 (`trustPolicyExclude`), 235a95e (cross-spawn accepted until 2026-12-05), 5ed13b2 and 7f22fdb (the zod and decode-uri-component acceptances SDK 58 ends), 829d6ec (the two `@graphql-tools/utils` acceptances it ends), with 389b615's and aa8cdbf's lines of `docs/security.md` |
| `0003-configure-biome-knip-oxlint-and-ci.patch` | `biome.json`, `knip.json`, `oxlint.config.mts`, `.mise.toml`, `Makefile`, `.github/` | fec8903 (Biome 2.6, knip 6.45), 83685e3 (skip `AppText` in the raw-text rule), c977735 (what the presets carry, oxlint's ignores), 389b615 (YAML formatting), 389c9cd and aa8cdbf (oxlint named in the Makefile, `.mise.toml` and Dependabot), 5ed13b2 (knip), 5e9623f (the `xcode-27` iOS runner) |
| `0004-anchor-init-and-port-pins-on-formatted-markdown.patch` | `scripts/` | fb30bfa (init's tests on Biome-formatted Markdown), 5ca93ed (init's anchors and the port pins), fec8903 and c977735 (their `scripts/` parts) |
| `0005-format-markdown-and-yaml-and-name-oxlint.patch` | every other Markdown file, `.claude/` | 389b615 (`biome format --write .`), 389c9cd and aa8cdbf (oxlint where ESLint was), the `docs/` parts of fec8903, 83685e3, c977735, 5ed13b2 and 5e9623f |
| `0006-send-the-expo-app-id-update-header.patch` | `app.config.ts`, `app-tooling.json`, `src/services/updates.ts` and its test, `.env.development`, `.env.example`, `.env.production`, `.github/workflows/cd-{internal,beta,production}.yml`, `docs/ota.md` | 150fb20 (the `expo-app-id` update request header from `EXPO_APP_ID` with OTA on, forwarded by the release callers, kept by `switchChannel`, asserted by the prebuild scenarios) |
| `0007-take-the-shared-eoas-pin.patch` | `.github/workflows/cd-{internal,beta,production,ota-hotfix}.yml`, `docs/ota.md` | d945e08 (the release callers stop passing `ota-cli-version: ${{ vars.OTA_CLI_VERSION }}`, which overrode the shared workflows' eoas 3.2.8 default with an empty string when the variable was unset; `docs/ota.md` drops the variable) |
| `0008-take-expo-sdk-58-1.patch` | `package.json`, `pnpm-lock.yaml` | 8313b57 (`expo` ~58.1.1, `@expo/metro-runtime` ~58.0.18, `expo-dev-client` 58.0.22, `expo-router` ~58.0.34, `@expo/fingerprint` ~0.22.0, and the lockfile; not `@playwright/test`, which the pin step writes) |
| `0009-take-cross-spawn-7-1-2.patch` | `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `osv-scanner.toml`, `docs/security.md` | 6f1a83f (cross-spawn 7.1.2 and the end of its advisory's acceptance; not commitlint, knip or oxlint, which the pin step writes) |
| `0010-keep-the-pages-grants-without-a-website.patch` | `.github/workflows/cd-production.yml`, `docs/decisions/0026-cd-pipelines-from-shared-workflows.md`, `docs/template-usage.md`, `scripts/init.test.mjs`, `scripts/release-workflows.test.mjs` | 4b7dd66 (the Pages grants stay for an app without a website) |
| `0011-take-expo-sdk-58-1-2.patch` | `package.json`, `pnpm-lock.yaml` | 4784bb8 (`expo` ~58.1.2, `@expo/metro-runtime` ~58.0.19, `expo-router` ~58.0.35, `expo-secure-store` ~58.0.4, `expo-status-bar` ~58.0.6, `react-native` 0.88.2, and the lockfile) |
| `0012-read-apptext-as-text-in-the-accessible-name-rule.patch` | `oxlint.config.mts` | d308ead (`AppText` among the accessible-name rule's `textComponents`) |
| `0013-run-the-ports-program-by-its-name.patch` | `scripts/e2e/maestro.test.mjs` | no commit yet: the `pnpm` shim runs `node_modules/.bin/ports`, not the package's file under `bin/` |

To regenerate the set when the adoption branch moves, in a scratch clone of the
template at the branch's new head:

1. Undo the pin step's part: restore `eslint.config.mjs` from 3ca933f, delete
   `.github/workflows/ci-dependency-age.yml`, take 3ca933f's `.mise.toml` with
   the branch's own edits to it (today one comment line, oxlint for eslint), and
   in `package.json` put the devDependencies listed above and the `check:lint`
   and `fix:lint` scripts back as fec8903 had them, with
   `@blinkbitcoin/app-tooling` at 3ca933f's `github:` specifier.
2. `pnpm install --lockfile-only --ignore-scripts`, and commit.
3. `git diff 3ca933f HEAD -- <paths>` for each row of the table, into its patch;
   a new path goes in the row it belongs to.
4. Check it: the patches applied to 3ca933f in name order give the commit's
   tree; then link the package, `pnpm install` and `pnpm exec sync-tooling --root .`, and
   compare with the branch's head.

Delete a patch when the template's main carries its changes.

A patch here is for what the template must change to take this tooling, never
for what the template keeps as a placeholder on purpose. Copy an app writes
itself, such as the store listing prose the release lanes' placeholder gate
(`assert_metadata_ready!`) stops on, comes from the scenario that needs it: the
files under `test/integration/scenarios/<name>/consumer-files/` are committed
over the consumer's main in that scenario's own cell (`run.sh`,
`overlay_consumer_files`), and publish-store-listing and publish-production
supply their `description.txt` and `full_description.txt` that way.

The harness stops with exit 2 when the template already carries a patch (`git apply --reverse --check` succeeds on the checkout), naming the patch to delete here, with its README row.
