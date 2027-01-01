<div align="center">

# Shared Workflows

The shared engineering baseline: reusable GitHub Actions workflows for<br>
React Native apps, Expo or bare, and the developer tooling every repo installs.

[![CI](https://github.com/blinkbitcoin/shared-workflows/actions/workflows/self-ci.yml/badge.svg?branch=main)](https://github.com/blinkbitcoin/shared-workflows/actions/workflows/self-ci.yml?query=branch%3Amain)
[![Smoke](https://github.com/blinkbitcoin/shared-workflows/actions/workflows/self-smoke.yml/badge.svg?branch=main)](https://github.com/blinkbitcoin/shared-workflows/actions/workflows/self-smoke.yml?query=branch%3Amain)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue)](LICENSE)

<sub><!--count:reusable-workflows-->24<!--/count--> reusable workflows · <!--count:scripts-->200<!--/count-->+ scripts · <!--count:tests-->3400<!--/count-->+ tests · one pinned commit · one tooling package</sub>

</div>

---

<p align="center">
  <img src="docs/assets/readme-hero.svg" alt="App repos carry a fifty-line ci.yml that calls the reusable GitHub Actions workflows here at one pinned release commit: Checks, Unit and E2E on every pull request; Prepare, Build and sign, and Release on the way to a store. Any repo, React Native or not, can install the @blinkbitcoin/app-tooling npm package for git hooks, linters, pinned tool versions, the security scanners and the store lanes, and an Expo app extends the Expo presets it carries. Every app gets green gates with security scanning, device E2E on iOS and Android, signed and verified builds, and store releases to TestFlight, Google Play and Huawei AppGallery, plus OTA updates." width="960">
</p>

Continuous integration for a React Native app is not a config file. It is
<!--count:shell-scripts-->180<!--/count-->+ shell scripts: install an Android SDK, boot an emulator that does not
hang, wait for Metro, hash the native inputs so a build cache means something,
decode signing secrets without leaving them on disk, upload a build and then
prove that the artifact uploaded is the one that was built.

Kept here rather than copied into each app repo, where they drift apart and the
same bug gets fixed three times. An app repo carries a fifty-line `ci.yml`
naming the workflows it calls; everything those workflows do lives here.

The same argument applies to the tooling that runs on a laptop — the hooks, the
linters, the pinned tool versions — so that lives here too, as
[`@blinkbitcoin/app-tooling`](packages/app-tooling). The workflows are React
Native specific, Expo or bare; the package is not, and any repo can install it.
It also holds the configuration every app runs as presets: under `presets/`
the ones any app extends — oxlint, Biome (code, Markdown and YAML), lefthook,
TypeScript, commitlint — and under `expo/` the ones only an Expo app does —
Jest, Metro, Playwright, fingerprint, the platform versions — so an app's own
config files keep only its paths and scopes. It also carries the
programs an app's Makefile calls rather than keeping its own copy: the
security scanners, the prebuild check, the ports, the store lanes its
`Fastfile` imports, and the doctor. The store setup skills ship beside it as
a Claude Code plugin, [`store-release`](plugins/store-release).

```mermaid
flowchart LR
  subgraph consumer [the app repo]
    caller["ci.yml — 50 lines"]
  end
  subgraph here [shared-workflows at the pinned commit]
    checks[Checks] --> unit[Unit] --> e2e[E2E]
    prepare[Prepare] --> build[Build and sign] --> ship[Upload and release]
    ship --> lane["publish-store<br/>a store lane"]
    ship --> rel["publish-github-release"]
    ship --> ota["publish-ota"]
  end
  caller --> checks
  caller --> prepare
```

**Where to start.** Three ways through this repository:

- **Adopting it in an app repo** — [Start here](#start-here) takes a new app or
  an existing one to its first green CI run. [Calling it](#calling-it) is the
  caller it ends with, [Pinning](#pinning) explains the one commit every call pins, and [What a
  consumer provides](#what-a-consumer-provides) is the short list of settings.
- **Debugging a red run** — [Every workflow and its
  jobs](#every-workflow-and-its-jobs) says which job owns the failure,
  [forensics.md](docs/forensics.md) is what a failed E2E run left behind,
  [cache-keys.md](docs/cache-keys.md) is why the cache missed.
- **Changing this repo** — [Repository layout](#repository-layout) says where a
  change belongs, [CONTRIBUTING.md](CONTRIBUTING.md) covers worktrees and
  commits, [consumer-guide.md](docs/consumer-guide.md) is the contract callers
  rely on.

## Start here

Two routes, each from nothing to the first green CI run. Each step links to
the page that explains it.

**What both need.** [mise](https://mise.jdx.dev) 2026.9.7 or newer (the first with the
`pypi:` backend the `.mise.toml` uses; `minimums.mise` in `versions.json`), which installs node and pnpm
from the app's `.mise.toml` at the majors `packages/app-tooling/versions.json`
pins (`tools.node`, `tools.pnpm`). The package, `@blinkbitcoin/app-tooling`, is a
git dependency at the same commit the workflow calls pin, installed with pnpm:

```json
"@blinkbitcoin/app-tooling": "github:blinkbitcoin/shared-workflows#<sha>&path:/packages/app-tooling"
```

No registry, no `.npmrc` and no token. The tarball the release publishes to
GitHub Packages is its attested copy, not what an app installs: `check-lockfile`
and the contract's `one-pin.one-commit` row both fail on a registry copy
([One commit everywhere](docs/consumer-guide.md#one-commit-everywhere)).

**New app.** Create it from the template,
[`blinkbitcoin/react-native-mobile-template`](https://github.com/blinkbitcoin/react-native-mobile-template):

1. **Use this template** on GitHub, or
   `gh repo create <owner>/<app> --template blinkbitcoin/react-native-mobile-template --private --clone`.
2. `mise trust && mise install`, `make install`, then `make init`, which
   renames the app (name, slug, identifiers, scheme, owner): the template's
   [template-usage.md](https://github.com/blinkbitcoin/react-native-mobile-template/blob/main/docs/template-usage.md).
3. The template arrives with its callers and the package at one pinned
   commit, and `pnpm exec sync-tooling --check` says "in sync". To move that
   pin, run the existing-app command below.
4. [The first green run](#the-first-green-run), below.

**Existing app.** It needs a `package.json`;
[adopting-an-existing-repo.md](docs/adopting-an-existing-repo.md) is the full
page.

1. In the app's root, with Node 22.12 or later and any pnpm (or
   `corepack enable`, which brings one):

   ```sh
   pnpm dlx --package="github:blinkbitcoin/shared-workflows#v0&path:/packages/app-tooling" sync-tooling
   ```

   It writes the app's `.mise.toml`: a new one names node and pnpm at those
   majors, and an existing one keeps its own node and pnpm lines.

   It moves an npm, yarn or bun app to pnpm, adds the package at the commit
   `v0` names, then the shared scripts, configuration, Makefile, `.mise.toml`
   and CI callers ([sync-tooling](docs/consumer-guide.md#sync-tooling)).
2. `mise install`, make the steps it names, then `pnpm exec check-contract`
   until nothing blocks. Each gate can be met with a script or switched off in
   the caller ([The two ways to satisfy a gate](docs/adopting-an-existing-repo.md#the-two-ways-to-satisfy-a-gate)).
3. [The first green run](#the-first-green-run), below.

### The first green run

What the repository needs before the first push, for `ci.yml` alone:

- [ ] **No secret.** `ci.yml`'s workflows run on `GITHUB_TOKEN`
  ([Secrets policy](docs/consumer-guide.md#secrets-policy)).
- [ ] **Actions allowed.** When the organisation limits which actions may run
  (Settings → Actions → General), allow `blinkbitcoin/shared-workflows` and the
  actions its workflows use.
- [ ] **Badges.** The Pages source stays "GitHub Actions", and `gh-pages` is
  exempt from any ruleset that requires a pull request
  ([`publish-badges.yml`](docs/consumer-guide.md#publish-badgesyml)).
- [ ] **Code scanning.** Out of the required checks; on a private repository,
  GitHub Advanced Security on
  ([`check-code-scanning.yml`](docs/consumer-guide.md#check-code-scanningyml)).
- [ ] **E2E.** At least one Maestro flow under `.maestro/`, or no `e2e` job yet:
  the contract blocks on an empty directory. The optional `E2E_IOS` and
  `WORKFLOWS_MACOS_RUNNER` variables are in
  [What a consumer provides](#what-a-consumer-provides).

Then commit and push. `checks` and `unit` run on the push, and `e2e` after
them; a red `Contract` job names each finding left, with its fix. Releases
come later: release-please on `GITHUB_TOKEN` needs "Allow GitHub Actions to
create and approve pull requests" (Settings → Actions → General), and every
release variable and secret is in the runbook's
[Variables and secrets](docs/release-runbook.md#variables-and-secrets).

## Calling it

`.github/workflows/ci.yml` in the app repo:

```yaml
name: CI
on:
  push: { branches: [main] }
  pull_request: { types: [opened, synchronize, reopened] }
permissions:
  contents: read
concurrency:
  group: ci-${{ github.ref }}
  cancel-in-progress: ${{ github.ref != 'refs/heads/main' }}
jobs:
  checks:
    name: Checks
    uses: blinkbitcoin/shared-workflows/.github/workflows/check.yml@3ec826bdaf20eaed38774915bd9924ca447c9538 # v0.34.0
  unit:
    name: Unit
    needs: checks
    if: ${{ needs.checks.outputs.unit-changed != 'false' }}
    uses: blinkbitcoin/shared-workflows/.github/workflows/test-unit.yml@3ec826bdaf20eaed38774915bd9924ca447c9538 # v0.34.0
  e2e:
    name: E2E
    needs: [checks, unit]
    # A skipped unit (a flows-only change) must not skip E2E with it.
    if: >-
      !cancelled() && needs.checks.result == 'success' &&
      contains(fromJSON('["success", "skipped"]'), needs.unit.result) &&
      needs.checks.outputs.e2e-changed != 'false'
    uses: blinkbitcoin/shared-workflows/.github/workflows/test-e2e.yml@3ec826bdaf20eaed38774915bd9924ca447c9538 # v0.34.0
```

That is the trimmed version. The full one — `workflow_dispatch`, the `labeled`
PR type with the `ios:` expression that is the only reason to have it, the
badge job and the E2E mock-API hooks — is [the consumer guide's
`ci.yml`](docs/consumer-guide.md#consumer-ciyml). It is byte-identical to
`test/fixtures/consumer-min/`'s caller and `test/consumer-contract.bats` keeps
it that way, so the example in the docs cannot drift from the one under test.

## How a job works

Every job checks the *consumer* repo out, then checks *this* repo out into
`.workflows/` at the exact ref that defines the running job, then runs its
scripts through `$WORKFLOWS_DIR`. A caller never references anything under
`scripts/` directly, and a job can never straddle two versions of this repo.

What runs inside is the consumer's own `package.json` script — `pnpm lint`
belongs to the app repo, and CI runs what a developer runs locally. Five gates
also have a fallback here for a consumer that ships no script of its own
(`check:generated`, `check:expo-health`, `check:audit`, `check:ci`, `check:secrets`), and
those log which of the two they picked. The rest have none: a missing script is
a failed gate, with a message saying so. See
[Script contract](docs/consumer-guide.md#script-contract).

## Every workflow and its jobs

Job names are what the Actions graph shows, so they are listed here next to
what makes them fail. A consumer's run renders `<caller job name> / <job name
below>` — `Checks / Dependencies`, `E2E / Build Android`.

### `check.yml` — the gates

| Job            | What it checks                                                               |
| -------------- | ---------------------------------------------------------------------------- |
| `Changes`      | Classifies the diff. `unit-changed`, `e2e-changed` and `docs-only` let callers skip a suite the change cannot affect |
| `Contract`     | Every requirement of this family the consumer does not meet, in one report  |
| `Code`         | Types, lint, format, unused code, spell — what `make check-code` runs        |
| `Generated`    | The i18n catalogs and the GraphQL documents match the sources they come from |
| `Docs`         | Doc freshness, command tables, table widths, mermaid blocks parse            |
| `Dependencies` | Expo SDK drift, vulnerability audit, lockfile provenance, licenses           |
| `App suites`   | The shared app suites against the app's own files (off until `app-suites: true`) |
| `Prebuild`     | Both platforms prebuild, and the config plugins emit what they claim         |
| `Release`      | Ruby syntax, fastlane lane parse, lane unit tests                            |
| `CI`           | actionlint, shellcheck and zizmor over the CI code                           |
| `Secrets`      | gitleaks over the new commits                                                |
| `Commits`      | commitlint over the PR's commits                                             |

### The rest, on a pull request or a push

| Workflow        | Jobs                                               | What it does                                                             |
| --------------- | -------------------------------------------------- | ------------------------------------------------------------------------ |
| `test-unit.yml`      | `Tests`                                            | Jest with coverage thresholds; uploads the report                        |
| `test-e2e.yml`       | `Build iOS` → `iOS`<br>`Build Android` → `Android` | A cached native build per platform, then boot, Metro, Maestro, forensics |
| `test-stories.yml`   | `Plan`<br>`Jest`<br>`Browser`<br>`Emulator`<br>`Summary` | An app's user stories (`packages/story-contract`), in Jest, in a browser and on an emulator, each none, smoke or full, in Jest also only those a change can affect; cheapest first, then one page that says what failed and how to run it locally |
| `build-web.yml`       | `Changes`<br>`Build`<br>`E2E`<br>`Deploy`          | Expo web export, the browser suite against it, GitHub Pages              |
| `publish-badges.yml`    | `Publish`                                          | Unit, E2E and coverage badges pushed to `gh-pages/badges/<branch>/`      |
| `check-code-scanning.yml`    | `Changes`<br>`Code scanning`                       | CodeQL on the consumer's query suite. Informational, never required      |
| `check-dependency-age.yml` | `Check`                                     | Fails when a pinned version is past its age limit while a newer release exists: runtime 30 days, development and `flake.lock` inputs 90. Weekly from its caller, never on a pull request |
| `check-security.yml`  | `Settings`<br>`Dependencies`<br>`Code`<br>`Policy`<br>`Bill of Materials`<br>`Bundle`<br>`Mobile`<br>`Binaries`<br>`Review`<br>`Review codebase`<br>`Verdict` | The security scanners, one job each, then one verdict that merges the SARIF and applies the threshold. Pull requests run the source scanners (osv-scanner, Semgrep, the install policy, the LLM diff review), the release pull request adds the bundle and the codebase review, and the production dispatch adds the native scan (mobsfscan), the built binaries and the bill of materials ([security.md](docs/security.md)) |
| `pr-title.yml`  | `Title`                                            | Conventional Commits lint on the PR title                                |
| `pr-closed.yml` | `Cancel runs`<br>`Clean badges`                    | Cancels the closed PR's in-flight runs, deletes its badges               |

### On the way to a store

| Workflow                 | Jobs                 | What it does                                                                                                 |
| ------------------------ | -------------------- | ------------------------------------------------------------------------------------------------------------ |
| `pr-release.yml`   | `Release`        | Keeps release-please's release PR open, starts the caller's CI on it, and starts the follow-on workflows at a cut tag |
| `pr-store-notes.yml`     | `Draft`              | Drafts the store notes into the release PR body, once, for a human to review before the release is cut; a dry run renders them from a body file and edits nothing |
| `build-prepare.yml`       | `Prepare`            | Version, build number, native fingerprint, `build-info.json` and store notes, as one `build-info` artifact |
| `build-ios.yml`     | `Build`              | Prebuild, pods, `fastlane ios build` then `verify`; uploads the IPA and dSYMs                                |
| `build-android.yml` | `Build`              | Prebuild, `fastlane android build` then `verify`; uploads the AAB, APK and mapping                           |
| `publish-store.yml`      | `Store`              | One store operation: upload, promote, staged rollout or halt (a fastlane *lane*)                               |
| `publish-github-release.yml`     | `Publish`            | Creates or moves a release with a fixed asset set and `SHA256SUMS`                                           |
| `publish-ota.yml`   | `Publish`            | Publishes an OTA update only when the native fingerprint is unchanged                                        |
| `publish-retry.yml` | `Retry`   | Re-runs the failed jobs of a promotion the green gate gave up on, once the build it waited for goes green |
| `publish-internal.yml` | `Prepare`<br>`Build iOS`<br>`Build Android`<br>`Upload iOS`<br>`Upload Android`<br>`Upload Huawei`<br>`Pre-release`<br>`OTA` | The whole internal pipeline in one call: build both platforms, upload to the internal tracks, publish the `-build.N` pre-release and the internal OTA update |
| `publish-beta.yml` | `Prepare`<br>`Promote iOS`<br>`Promote Android`<br>`Release`<br>`Promote Huawei`<br>`Attach store notes`<br>`OTA` | The whole beta promotion in one call: it never builds, it promotes what internal built |
| `publish-production.yml` | `Prepare`<br>`Security`<br>`Release iOS`<br>`Release Android`<br>`Release Huawei`<br>`Phased iOS`<br>`Rollout Android`<br>`Halt Android`<br>`Release`<br>`Attach stage note`<br>`OTA`<br>`Web` | The whole production release or rollout change in one call |
| `publish-store-listing.yml` | `Push/Pull iOS listing`<br>`Push/Pull Android listing` | The store page, not a release: pushes the consumer's metadata tree or reports what the consoles hold |

The last four chain the others with explicit inputs and no `vars`; the caller keeps the trigger, the concurrency group, the permissions and the secrets ([pipeline workflows](docs/consumer-guide.md#pipeline-workflows)).

`build-prepare.yml` can also block until a named CI workflow is green for the
same sha, which is how a release refuses to build on a red `main`.

### This repo's own

| Workflow           | Jobs                              | What it does                                                                                   |
| ------------------ | --------------------------------- | ---------------------------------------------------------------------------------------------- |
| `self-ci.yml`      | `Changes`<br>`Checks / CI`<br>`Checks / Secrets`<br>`Checks / Versions`<br>`Checks / Spell`<br>`Checks / Commits`<br>`Unit / Tests / Native and release`<br>`Unit / Tests / CI and security`<br>`Unit / Tests / Repository`<br>`Unit / Package`<br>`Unit / Ruby`<br>`Store notes / Dry run / Draft`<br>`Store notes / Validate` | The gates of `make check`, a job each so a run names the one that failed, and the store notes dry run - this repository only. `Changes` skips CI, Versions and Package when the diff cannot affect them |
| `self-checks.yml`  | `CI`<br>`Secrets`<br>`Versions`<br>`Spell`<br>`Commits` | shellcheck, actionlint and zizmor; gitleaks; version agreement; typos; commitlint. Called by `self-ci.yml` |
| `self-unit.yml`    | `Tests / Native and release`<br>`Tests / CI and security`<br>`Tests / Repository`<br>`Package`<br>`Ruby` | The bats suite in three groups (`scripts/self/test-group.sh`), the suites of every package under `packages/` and of the Node scripts, and the Ruby lanes' unit tests (`make test-fastlane`). Called by `self-ci.yml` |
| `self-store-notes.yml` | `Dry run`<br>`Validate` | `pr-store-notes.yml` run for real against the template in a dry run, then its `section` output checked. Called by `self-ci.yml` and `self-publish.yml` |
| `self-smoke.yml`   | `Checks`<br>`Unit`<br>`E2E`<br>`Checks (bare)`<br>`Unit (bare)`<br>`E2E (bare)`<br>`Prepare`<br>`Build iOS`<br>`Prepare (bare)`<br>`Build iOS (bare)` | Runs the family against a real consumer repo and a bare React Native test app, each including the unsigned iOS release build (together about 250 billed macOS minutes a week). Weekly, and on dispatch |
| `self-dependency-age.yml` | `Check` | `make check-dependency-age`: fails when a pinned development dependency or a tool in `versions.json` is past its age limit, 90 days, while a newer release exists. Weekly, and on dispatch |
| `self-integration.yml` | `Scenarios (default 1/2)`<br>`Scenarios (default 2/2)`<br>`Scenarios (slow)`<br>`Recordings (default)`<br>`Recordings (slow)` | `make test-integration`: every integration scenario under act on a sealed Docker network, the Android release build in the slow set, replayed from the recording store actions/cache restores; a push downloads what that lacks, for its own run only. The `Recordings` jobs are the nightly ones: they record a new store when the inputs changed, prove it with a replay and save it. On every push to `main`, nightly, and on dispatch |
| `self-failing-runs.yml` | `Report` | After each run on `main` of `self-integration.yml`, `self-release.yml`, `self-smoke.yml` and `self-dependency-age.yml` that nobody started by hand: opens an issue when it failed, adds to it on the next failure, closes it when one passes. The nightly run of `self-integration.yml` has an issue of its own |
| `self-release.yml` | `Release what passed`<br>`Release PR`<br>`Show on the release PRs` | Tags each merged release PR whose code passed the integration scenarios on `main`, and starts `self-publish.yml` at the tag; one merged before they ended goes out when they pass. release-please then maintains one version PR per component, and each shows whether merging it releases at once |
| `self-publish.yml` | `Store notes`<br>`Major tag`<br>`Publish app-tooling`<br>`Publish story-contract`<br>`Publish shard-runner`<br>`Let the commit go`<br>`Report` | At a release's tag. For the workflows' release the store notes dry run, then `v0` and `v0.<minor>` move; for a package's (`@blinkbitcoin/app-tooling`, `@blinkbitcoin/story-contract`, `@blinkbitcoin/shard-runner`) its tests, then it is packed, attested and published. A failure opens an issue, which a repeated run that passes closes |

## Repository layout

| Path                   | Responsibility                                                                                                            |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `.github/workflows/`   | The <!--count:workflows-->34<!--/count--> workflows above. Thin: a workflow wires inputs and calls a script                                                  |
| `.github/actions/`     | <!--count:actions-->5<!--/count--> composite actions — `setup`, `maestro`, `native-key`, `free-disk`, `forensics` — the steps repeated across workflows |
| `scripts/checks/`      | A gate each: audit, commits, dependency-age, expo-health, generated, secrets; plus the scripts that pick the consumer's over this repo's   |
| `scripts/ci/`          | Runner plumbing: Android SDK, KVM, disk pressure, pnpm store, badges, cancel-runs, tool versions                          |
| `scripts/e2e/`         | The E2E machine: simulator and emulator boot, Metro start and wait, Maestro run, timeouts, forensics collection           |
| `scripts/native/`      | Prebuild, pods, the iOS and Android build and packaging steps; `expo/` and `bare/` hold what differs per native stack     |
| `scripts/release/`     | Version resolution, fingerprints, build info, store notes (and their draft into the release PR), assets, hashes, secrets |
| `scripts/security/`    | `check-security.yml`: a runner per scanner job, `scan.sh` (every job, then the verdict), the custom Semgrep rules, the CI bridges |
| `scripts/runner/`      | Self-hosted macOS and Linux runners: the machine and the runners set up, and the hooks that clean before and after every job |
| `scripts/setup/`       | A consumer's machine setup: toolchain, Android SDK and emulator, iOS, and all of them in order                            |
| `scripts/ota/`         | Fingerprint baseline and gate, export, publish, smoke                                                                     |
| `scripts/web/`         | Expo web export, Playwright install, cache keys, run                                                                      |
| `scripts/hooks/`       | Git hooks a consumer installs from the package: the reinstall when the lockfile moved                                     |
| `scripts/lib/`         | Shared bash: common helpers, env building and validation, the marker-delimited body section, git cleanliness, versions, the integration harness's locks |
| `scripts/integration/` | The isolated integration tests: the run harness (`make test-integration`), the resolver sink, the package proxy that records the registries once and replays them, the fake GitHub that serves the repositories, tarballs and release downloads and answers the API calls the workflows make from its own state, the stand-ins for the AI provider and the app stores, the check of each run against what its scenario expects, the test authority and the runner and act images, the snapshot of the working tree, the mirror of every action the workflows use, and the fixture consumer, migrated by local patches and pinned to the snapshot |
| `scripts/self/`        | This repo's own upkeep: version agreement and the files `versions.json` generates, the workflow interfaces the contract check reads, the major tag, the local smoke and its Android SDK, the copies the package ships, the adoption-doc table, the store notes dry run's section check, the self-CI change classifier, the bats groups and the Ruby lanes' tests CI runs, the timing of `make check`, the app-tooling pack the release attests, the proof on a real simulator that the E2E ports reach an iOS app |
| `test/`                | <!--count:bats-files-->210<!--/count-->+ bats files, <!--count:tests-->3400<!--/count-->+ tests, plus `fixtures/consumer-min/` and `fixtures/consumer-bare/` — the callers the docs are held to |
| `packages/app-tooling/` | `@blinkbitcoin/app-tooling` — the pinned tool table, the contract a consumer is checked against, the repository guards, the badge renderer, the store notes generator, the security scanners, the store lanes (`fastlane/`), the shared app suites, the programs an app's Makefile calls (ports, prebuild check, script tests, doctor), the Maestro suite runners for a laptop and the web preview server, `sync-tooling`, which sets an app up and keeps it in step, and `check-dependency-age`; under `presets/`, the presets any app extends: oxlint, Biome, lefthook, TypeScript, commitlint; under `expo/`, the ones only an Expo app does: Jest, Metro, Playwright, fingerprint, platform versions |
| `packages/story-contract/` | `@blinkbitcoin/story-contract` — user stories as an executable contract, compiled to Maestro flows; its own lockfile and `make test-story-contract` |
| `packages/shard-runner/` | `@blinkbitcoin/shard-runner` — E2E flows split into shards and run in parallel on a provider, Namespace.so or local emulators; its own lockfile and `make test-shard-runner` |
| `plugins/store-release/` | The Claude Code plugin an app installs for store setup: four skills (consoles, credentials, metadata, setup), each with its offline tests; `.claude-plugin/` at the root is the marketplace that offers it |
| `plugins/story-contract/` | The Claude Code plugin for writing user stories with `@blinkbitcoin/story-contract`; the same marketplace offers it |
| `deploy/ota/`          | A Docker Compose deployment of the self-hosted OTA update server, only needed when OTA is on                              |
| `docs/`                | The consumer guide, the adoption page, the release runbook, OTA and security pages, the decision records, and the three explainers ([index](docs/README.md)) |

## The pinned tool versions

CI is shared by reference; the tools a developer runs are not. A pre-commit
hook and a CI gate have to run the *same* `typos` binary or a commit passes
locally and fails on the runner — so the versions live in one place and every
other file is checked against it.

`packages/app-tooling/versions.json` is that place, published as
`@blinkbitcoin/app-tooling`. `check-tool-versions` asks each tool its own
version rather than reading a provisioner's config, so it works the same under
mise here and under a Nix flake elsewhere:

```sh
# From the package, installed as a git dependency (Start here):
pnpm exec check-tool-versions
pnpm exec check-tool-versions typos shellcheck
```

`versions.json` is the only file a version is edited in.
`node scripts/self/render-versions.mjs --write` generates `scripts/lib/versions.sh`
(and its package copy) and the whole `[tools]` block of `.mise.toml`, between its
`# versions:start` and `# versions:end` markers, from it: every tool of its `mise`
list, `act`, `jq`, `semgrep` and `ruby` included. `make check-version-pins`
first fails on a generated file that is not what `versions.json` makes, then on
a workflow or action input default, still written by hand, that disagrees with
the pin it mirrors.

## Pinning

Pin every call to a release's full commit SHA with its version beside it
(`check.yml@<sha> # vX.Y.Z`), and take `@blinkbitcoin/app-tooling` at that same
commit: one version runs in CI and on a laptop. A tag such as `@v0` is refused
by the contract check, because it moves on GitHub's side while the package
stays put. Dependabot moves the pins, and `pnpm exec fix-tooling-pin` moves the
package on the same pull request -
[Versioning](docs/consumer-guide.md#versioning) has the details.

## What a consumer provides

Run `pnpm exec check-contract` in your repo for the list, checked rather
than read: it reports every requirement of
the workflows your callers actually name, with a fix per finding.
`check.yml` runs the same check as its first job, so an adopting repository
gets one explanatory failure instead of nine parallel ones. See
[the contract check](docs/consumer-guide.md#the-contract-check).

**No secrets.** Every workflow here runs on `github.token`. Store credentials
only ever enter the release workflows a repo chooses to call, from that repo's
own secrets.

Two repo variables are worth setting. `E2E_IOS=true` runs the iOS suite on
every push to `main` — macOS bills at ten times the Linux rate on a private repo, free on a public one, so it is opt-in
per repo, and a PR runs it only with an `e2e:ios` label.
`WORKFLOWS_MACOS_RUNNER` moves iOS off `xcode-27` onto another label or a
self-hosted box, one with the pinned Xcode; a caller's `linux-runner` moves
Android E2E onto a self-hosted Ubuntu machine the same way
([runners](docs/runners.md)).

A few optional secrets. `pr-release.yml` starts the release PR's CI itself
(its `ci-workflow` input, through `scripts/release/dispatch-release-pr-ci.sh`),
because a PR opened with `github.token` gets a `pull_request` run that never
gets a job. To have release-please open the PR as someone whose PR triggers CI
like any other, set `RELEASE_TAGGER_APP_ID` and `RELEASE_TAGGER_APP_PRIVATE_KEY`,
a GitHub App, which is preferred; `RELEASE_PLEASE_TOKEN` is the fallback when
no App is configured. `ANTHROPIC_API_KEY` or `OPENAI_API_KEY` on
`check-security.yml` run its two LLM review jobs, which report skipped without
one; on `pr-store-notes.yml` and `build-prepare.yml` they add the LLM pass to
the store notes, which are drafted without it otherwise. And `consumer-token`, only when the consumer
repository a workflow checks out is private.

## Documentation

[**Adopting it in an existing app**](docs/adopting-an-existing-repo.md) is the
page for a repository that was not generated from the template: what it has to
provide, per workflow it calls, and the two ways to satisfy each gate.

[**Consumer guide**](docs/consumer-guide.md) is the contract: every input,
output and secret, the full caller examples, and the gotchas encoded here so
they do not have to be rediscovered. The rest explain the parts that surprise
people — [**cache keys**](docs/cache-keys.md) (what invalidates a cache),
[**forensics**](docs/forensics.md) (what a failed E2E run leaves behind),
[**runners**](docs/runners.md) (labels, billing, KVM, disk, the self-hosted
Mac and Linux machine) and the Mac's [**tart mode**](docs/runners-tart.md) (a fresh virtual machine per job).

[**Release runbook**](docs/release-runbook.md) is everything between a merged
PR and users having it: the release steps, versions and build numbers, store
notes, rollback and hotfix. [**OTA**](docs/ota.md) covers turning over-the-air
updates on and the self-hosted update server in `deploy/ota/` (xprem, in simple
mode against an Expo account, published to with its `eoas` CLI); [**security**](docs/security.md)
covers the scanners `check-security.yml` runs and their verdict; and
[**decisions**](docs/decisions/README.md) records why the CI, release and
tooling choices were made. [docs/README.md](docs/README.md) is the index of
every page.

[`blinkbitcoin/react-native-mobile-template`](https://github.com/blinkbitcoin/react-native-mobile-template)
is the app repo these were built for, and the worked example of every caller.

## License

MIT — see [LICENSE](LICENSE).
