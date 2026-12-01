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

`0003-fill-store-listing-copy.patch` replaces the template's "Replace this text"
prose in `fastlane/metadata/ios/en-US/description.txt` and
`fastlane/metadata/android/en-US/full_description.txt` with plain sample copy.
It stands in for what a real app writes before its first production release:
the lanes' placeholder gate (`assert_metadata_ready!`) stops on that text, as it
should, so the production and store listing scenarios would never get past it.

`0004-skip-app-text-in-raw-text-rule.patch` adds `"skip": ["AppText"]` to
`noReactNativeRawText` in the template's `biome.json`. Biome 2.6 made the rule
stable, and the Biome preset skips only `Trans`: the rule cannot see that the
template's own text component, `AppText`, renders a `<Text>`, so it reported
every raw string inside `<AppText>` (14 errors). An app's skip list adds to the
preset's (`biome.test.mjs`), so the template names only `AppText`. The template
must make the same change to its `biome.json` when it adopts this tooling.
Measured with Biome 2.6.9 and oxlint 1.95.0 and the presets over the template
with 0001 to 0004 applied: no lint errors (Biome still warns 15 times on
`noTemplateCurlyInString` in `scripts/release-workflows.test.mjs`, which
`biome lint .` does not fail on).

`0005-format-markdown-and-yaml-with-biome.patch` is `biome format --write .`
(Biome 2.6.9, the preset) over the template with 0001 to 0004 applied: 23
Markdown and YAML files, with tables padded to their widest cell, `*emphasis*`
written as `_emphasis_`, list bullets as `-`, YAML strings single-quoted and the
code blocks inside Markdown formatted. Without it the check scenario's `code` /
Format job fails on every one of them. The template must run the same command
over its own files when it adopts this tooling. The preset reads front matter
as YAML (`markdown.parser.frontmatter`), so the patch pads the tables in the
body of `.claude/skills/native-setup/SKILL.md` and leaves its front matter, and
the `Bash(make setup:*)` patterns in `allowed-tools`, as they are. It does not
touch `CHANGELOG.md`: the preset does not format a release-please changelog,
which is rewritten on every release. 0002's own addition to
`scripts/init.test.mjs` is Biome-formatted too (one `assert.match` on a single
line), which Format otherwise fails on. It also carries the template's
5ca93ed: the formatting moves nine of `scripts/init.manifest.json`'s anchors
(padded tables, `_emphasis_`, `dependabot.yml`'s one-line `update-types`), so
each anchor matches the formatted text, and `scripts/port-pins.test.mjs` reads
`docs/local-dev.md`'s port table with any padding after a cell. Without it the
test-unit scenario's Scripts tests fail 32 times (31 in `init.test.mjs`, one in
`port-pins.test.mjs`). The template must make the same change.

The harness stops with exit 2 when the template already carries a patch (`git apply --reverse --check` succeeds on the checkout), naming the patch to delete here, with its README row.
