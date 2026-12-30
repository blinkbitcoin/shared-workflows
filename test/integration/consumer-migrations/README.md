# Consumer migrations

There are none today: the template's `main`, at the commit
`test/integration/consumer.json` names, takes this repository's tooling as it
is.

A change here that needs the template to change with it puts that change here as
a patch, until the template's `main` carries it. `scripts/integration/consumer.sh`
applies every `*.patch` in this directory to the template checkout before it
pins `@blinkbitcoin/app-tooling` to the snapshot, in name order
(`0001-what-it-does.patch`), with `git apply --index`. A patch that does not
apply stops the harness with exit 2.

- **Make one** with `git diff <consumer.json's commit> <the template's commit>`
  in the template. Leave out what `sync-tooling` writes (its pins, scripts and
  managed blocks): the pin step runs it, so the harness still tests it.
- **Name it here**, in one line: the patch, the paths it changes and the
  template's commit or pull request it stands in for.
- **Delete it** when `consumer.json` moves to a commit that carries it. The
  harness stops with exit 2 when the template already does (`git apply --reverse
  --check` succeeds on the checkout), naming the patch.

When `consumer.json` moves, three things move with it: the copy of the
template's `app.config.ts` in
`packages/app-tooling/test/fixtures/platform-versions-types/`, `FASTLANE_VERSION`
in `scripts/integration/fake-github-api.mjs` when the template's `Gemfile.lock`
has another fastlane, and the build number the release scenarios name
(`v0.10.3-build.1274`: the template's commits plus one, plus 1000). That number
is also inside the `build-info.json` assets of the scenarios' `github.json`,
where it is base64 and a text search does not find it.

A patch here is for what the template must change to take this tooling, never
for what the template keeps as a placeholder on purpose. Copy an app writes
itself, such as the store listing prose the release lanes' placeholder gate
(`assert_metadata_ready!`) stops on, comes from the scenario that needs it: the
files under `test/integration/scenarios/<name>/consumer-files/` are committed
over the consumer's main in that scenario's own cell (`run.sh`,
`overlay_consumer_files`), and publish-store-listing and publish-production
supply their `description.txt` and `full_description.txt` that way.
