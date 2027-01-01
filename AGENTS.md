# Agent guide

The shared engineering baseline, in two halves. Reusable GitHub Actions
workflows, composite actions and bash scripts for building, testing and
releasing React Native apps, Expo or bare; and the one package a repo installs,
`packages/app-tooling`, published as `@blinkbitcoin/app-tooling`: the
developer tooling that is not React Native specific at its top level; under
`presets/` the Biome, oxlint, lefthook, TypeScript and commitlint presets every
app extends, Expo or bare; and under `expo/` the Jest, Metro, Playwright,
fingerprint and platform-versions presets only an Expo app does. Consumers
pin one release commit (`<sha> # vX.Y.Z`) and call the workflows; nothing here is copied into their repos. The published
contract is [`docs/consumer-guide.md`](docs/consumer-guide.md) — a change to an
input, output, secret or env var is a change to every app that pins this repo.

Read this file before touching anything. `make help` is the source of truth for
commands, and `test/docs-contract.bats` fails the build if it and the table
below drift apart.

## Layout

```
.github/workflows/  the reusable workflows (workflow_call) + this repo's self-* CI
.github/actions/    composite actions (setup, maestro, forensics, free-disk, native-key)
scripts/checks/     the check.yml steps (audit, commits, expo-health and expo-only, generated, secrets),
                    and check-dependency-age.yml's one (dependency-age),
                    and run-script and run-consumer-or, which run the consumer's own script when it has one
scripts/ci/         shared CI plumbing (changed-class, check-ci, pnpm-install, tool-version, gh-pages badges)
scripts/e2e/        simulators, emulators, Metro, Maestro, forensics collection, and the user
                    stories of test-stories.yml (stories-plan, run-stories, stories-record,
                    stories-summary)
scripts/native/     prebuild, pods, the Xcode an iOS job selects (select-xcode), iOS/Android
                    builds and packaging; expo/ and bare/ hold
                    each native stack's prebuild, app-config, metro-start and fingerprint
scripts/ota/        expo-updates export, fingerprint gate, publish, smoke
scripts/release/    version and store notes resolution, fastlane invocation, release assets,
                    the artifact verifiers (verify-ios, verify-android; lib/verify-common.sh),
                    the release PR's dispatches (dispatch-release-pr-ci, dispatch-at-tag)
scripts/security/   check-security.yml: one scanner runner per job and their lib/runner.sh,
                    scan.sh (every job, then the verdict), and the CI bridges
                    (settings, artifact-prefix, run-job, verdict, label-sarif, binaries-fetch)
scripts/runner/     self-hosted runners: host-setup (the machine's checks, then the mode's
                    adapter), platform/ (what differs per operating system, macos.sh and
                    linux.sh, chosen by uname -s), lib.sh (the helpers every mode shares),
                    adapters/ (one per mode: host, runners directly on a Mac or Ubuntu
                    machine; tart, a virtual machine per job on a Mac), github-app (the GitHub App client
                    that registers a just-in-time runner), tart/ (the tart mode's slot loop,
                    disk cleaner, image build and Packer template), job-cleanup (the
                    job-started and job-completed hooks) and remote-setup (ships them to the
                    machine over ssh and runs host-setup there)
scripts/setup/      a consumer's machine setup (toolchain, android, ios, all), pins in lib/versions.sh
                    (generated from packages/app-tooling/versions.json)
scripts/web/        web export, Playwright install and run
scripts/hooks/      git hooks a consumer installs from the package (install-if-lockfile-changed,
                    test-changed)
scripts/self/       this repo's own upkeep (check-version-pins, render-versions, render-interfaces,
                    render-caller-permissions,
                    tag-major, release-tested (tags a merged release PR once its code passed the
                    integration scenarios), report-failing-run (an issue while a run fails
                    that no pull request shows), smoke-android-sdk (the Android SDK the harness provisions), package-copies, pack-app-tooling,
                    render-contract-table, check-store-notes-section, changed-gates, test-fastlane,
                    test-launch-arguments (the E2E ports on a real simulator),
                    test-group, which splits the bats suite into CI's three groups, and
                    time-step and timing-report, which time make check)
scripts/integration/ the isolated integration tests' own parts: run (the harness behind make
                    test-integration: the sealed network, the fakes, act per scenario),
                    run-or-record (what the target runs: run, and on a machine that lacks a
                    recorded download, run again for those scenarios while fetching it),
                    resolver-sink (the answer to every host no fake serves), package-proxy (the
                    package registries, recorded once with --record and replayed after),
                    fake-github (github.com, codeload, the API and uploads: git over smart HTTP,
                    tarballs, release downloads from its own releases or else through the proxy,
                    501 for anything undeclared)
                    with fake-github-api (the calls the workflows make: refs, releases, pull
                    requests, dispatches, uploads, answered from the fake's own state), llm-stub
                    (the AI provider, one fixed answer), stores-sink (the app stores, every
                    request refused and logged) and fake-ota (the OTA update server eoas
                    publishes to and the smoke check asks, as updates.integration.test),
                    assert-run (the verdict: each run's requests and the fake GitHub's and OTA
                    fake's state against the scenario's expectations), test-ca (the authority
                    and server certificate, kept in the user's cache), build-images (the runner
                    and act images, from test/integration/images), snapshot (the working tree as
                    one commit, never touching the checkout's index or refs), mirror-actions
                    (every action the workflows and callers use, kept in the user's cache; a tag
                    or branch moves only with --record) and consumer (the template at
                    test/integration/consumer.json, migrated by any patches in
                    test/integration/consumer-migrations/ until the template's main carries
                    them, then pinned to the snapshot by the package's fix-tooling-pin, once the
                    fake GitHub runs); the scenarios are test/integration/scenarios/<name>/
scripts/lib/        sourced bash helpers (common, versions, *-env, expo-config, changed-files,
                    body-section, git-clean, verify-common, lock) and native-stack, the dispatch
                    to scripts/native/<stack>/;
                    e2e-env is one entry over shared-env (shared with release-env) and
                    e2e-app, e2e-ios, e2e-maestro, e2e-metro and e2e-ports
test/               the bats suite + fixtures/ (consumer-min, the Expo caller the guide is held to;
                    consumer-bare, a bare React Native app; both kept byte-identical to the guide)
plugins/            the Claude Code plugins apps install: store-release (four store skills, each
                    with its offline suite under skills/<name>/tests) and story-contract (user
                    story authoring); .claude-plugin/ at the root is the marketplace that
                    offers them
packages/           app-tooling (tooling any repo installs, in TypeScript with its own lockfile and
                    `make test-app-tooling`: the programs and modules are src/, compiled to the
                    committed dist/ an app runs, tests under test/; presets/ holds the presets every
                    app extends and expo/ those only an Expo app does (and the 0.12 paths
                    of presets/, kept as aliases), src/lib/platforms.mts the platform versions;
                    sync/ what sync-tooling brings into an app: files/ the configuration and
                    CI callers it creates, app.mk the make targets every app includes,
                    dev-dependencies/ the npm versions it pins there,
                    security/ the scanner copies and src/lib/security-*.mts their modules,
                    src/lib/native-stack.mts the Expo-or-bare rule every part applies,
                    e2e/ the Maestro suite runner copies, src/bin/serve-dist.mts the web preview,
                    src/bin/trace-run.mts where a GitHub Actions run spent its time,
                    src/bin/check-dependency-age.mts the age limit on pinned versions,
                    runner/ the runner script copies src/bin/setup-macos-runner.mts and
                    src/bin/setup-linux-runner.mts ship,
                    test/fixtures/template/ the template's files, before and after);
                    story-contract (`@blinkbitcoin/story-contract`: executable user stories
                    compiled to Maestro flows and to Jest tests on a virtual phone (src/jest), or
                    played in a browser on the app's web build (src/web-app), with its own lockfile
                    and `make test-story-contract`;
                    plugins/story-contract is its Claude Code plugin); shard-runner
                    (`@blinkbitcoin/shard-runner`: E2E flows split into shards and run on a
                    provider, Namespace.so or local emulators; TypeScript, with its own lockfile and
                    `make test-shard-runner`)
deploy/ota/         the self-hosted OTA update server (Docker Compose), only needed with OTA on
docs/               consumer-guide, adopting-an-existing-repo, release-runbook, ota, security,
                    decisions/ (the architecture decision records), cache-keys, forensics,
                    runners; README.md is the index
```

## Commands

Every row is a make target; nothing here is run through a package manager.
Every recipe line of the gates `make check` runs goes through `$(TIMED)`
(`scripts/self/time-step.mjs`), and the test targets write JUnit reports beside
it, so a run says which target and which test took the time instead of leaving
it to a guess (CONTRIBUTING.md, "Where the time goes"). A new gate's recipe
lines start with `$(TIMED)` too; `test/self-workflows.bats` fails otherwise.

| Target | |
|---|---|
| `make setup-hooks` | Install the git hooks (lefthook, from `.mise.toml`) — clone-wide, see the worktree rule |
| `make check` | Everything self-ci runs: `check-ci`, the six test suites, the version checks, `check-spell` and `check-secrets`; timed into `.timing/<run>/`, and ends by printing where the time went |
| `make check-ci` | The CI code: shellcheck over every script under `scripts/` (bash strict), actionlint over the workflows and composite actions, and zizmor's security audit of both (offline, medium and up; policy in `.github/zizmor.yml`, passed with `--config`) |
| `make test` | Every test suite: `test-unit`, `test-app-tooling`, `test-story-contract`, `test-shard-runner`, `test-scripts` and `test-fastlane` |
| `make test-unit` | The bats suite over the scripts, the workflows' shape and the docs' facts; `TEST_UNIT_GROUP=<group>` runs one of the three groups CI runs side by side (`scripts/self/test-group.sh`) |
| `make test-app-tooling` | Lint, typecheck and test `packages/app-tooling` (TypeScript, with its own lockfile), 100% coverage over `src/` and `expo/`; fails when the committed `dist/` is not the build of `src/` |
| `make test-story-contract` | Lint, typecheck and test `packages/story-contract` (TypeScript, with its own lockfile), 100% coverage over `src/` and `runtime/`: `node:test`, and Jest for the virtual phone in `src/jest`; fails when the committed `dist/` is not the build of `src/` |
| `make test-shard-runner` | Lint, typecheck and test `packages/shard-runner` (TypeScript, with its own lockfile), 100% coverage over `src/`; fails when the committed `dist/` is not the build of `src/` |
| `make test-scripts` | `node:test` for the Node scripts under `scripts/`, one test file each, 100% coverage |
| `make test-fastlane` | Unit tests of the Ruby lanes the package ships (`packages/app-tooling/fastlane`), under Bundler, gems in `.gems/` |
| `make check-version-pins` | Fail when `scripts/lib/versions.sh` or the `[tools]` block of `.mise.toml` is not what `packages/app-tooling/versions.json` generates, or a workflow default disagrees with it |
| `make check-tool-versions` | Fail when an installed tool is not the version `packages/app-tooling/versions.json` pins |
| `make check-spell` | typos over the whole repo |
| `make check-secrets` | Scan the new commits for committed secrets (gitleaks): those the default branch does not have, and in CI on that branch those since the last clean one; `ARGS=--all` for the whole history |
| `make test-smoke-local` | The `build-prepare` scenario in the sealed integration harness — Docker required, no GitHub and no push; not part of `check` (CONTRIBUTING.md, "Running the release pipeline locally") |
| `make test-smoke-local-android` | `test-smoke-local`, then the `publish-internal` scenario: the unsigned Android build, amd64 with a provisioned Android SDK |
| `make test-integration` | Run the workflow scenarios under `test/integration/scenarios` with act, in containers on a Docker network with no route out, where every outside host is a local fake (`SCENARIO=<name>` for one, `SET=slow` for the slow set, `ARGS=--record` to refresh the recorded downloads, `ARGS=--record-missing` to record only what they lack, which a local run does by itself when a download is missing, `ARGS=--refresh-cache` to empty the act caches of the scenarios run first); each run's logs in `.integration/<run>/`; Docker required, not part of `check` (CONTRIBUTING.md, "Running the integration tests") |
| `make prune-integration-caches` | Free the integration harness's caches: act caches of scenarios gone or unused for 14 days, proxy entries not served or recorded for 14 days, action checkouts no run's `actions.txt` names, consumer pins not reused for 14 days (`INTEGRATION_PRUNE_DAYS`); refused while a run is in progress; not part of `check` |
| `make watch-integration` | Watch the newest integration run live in a second terminal, one line per scenario: state, time against its ceiling, and the job and step it is in (`ARGS='--run <dir>'`, `ARGS=--once`); not part of `check` |
| `make test-launch-arguments` | Prove on a real iOS simulator, with the pinned Maestro, that the E2E ports reach an app at launch (`scripts/self/test-launch-arguments.sh`) — Xcode and `scripts/ci/maestro-install.sh`'s Maestro required; not part of `check` |
| `make report-timing` | Show where the last check or test run spent its time: each target, the 20 slowest tests and suites, from the newest run under `.timing/` |
| `make report-run-timing` | Show where a GitHub Actions run spent its time - queues, slowest steps, critical path - with `trace-run` and your own `gh` login (`RUN=<run URL>`, `ARGS='--logs --compare <run>'`); not part of `check` |
| `make check-dependency-age` | Fail when a pinned development dependency (`sync/dev-dependencies/package.json`, app-tooling's own `devDependencies`) or a tool `versions.json` pins is past its age limit, 90 days, while a newer release exists, read from the npm registry and GitHub releases with `check-dependency-age`; needs the network, so not part of `check` (`self-dependency-age.yml` runs it weekly) |
| `make help` | Show every target with its description |

## Rules of the road

- **Do all branch work in a git worktree**
  (`git worktree add ../shared-workflows-<topic> -b <branch> origin/main`),
  never by switching branches in the shared clone: several agent sessions share
  that checkout, and a commit made there lands on whatever branch another
  session left checked out. **`make setup-hooks` is the one thing that is not
  worktree-scoped:** a worktree shares `.git/hooks` with the main checkout, so
  running it from a topic worktree makes these hooks live in every worktree of
  the clone. That is intended once this is on `main` — one `make setup-hooks` per
  physical clone — but a branch that changes `lefthook.yml` changes what every
  sibling worktree runs. `mise exec -- lefthook uninstall` reverses it.
- **Prove the checkout is current before reading a line of it.** A worktree
  your tooling made for you may have been cut from a local `main` that is
  weeks old, and a review of stale code is guessing: one session reviewed a
  tree 117 commits behind and reported findings in files that had since moved
  or been fixed. Before any review, investigation or change, run
  `git fetch origin` and then `git rev-list --count HEAD..origin/main`; it must
  print `0`. If it does not and the branch has no commits of its own, move it
  with `git merge --ff-only origin/main`; if it has commits, rebase them onto
  `origin/main` first. Name the commit you worked from (`git rev-parse --short
  HEAD`) in the review or PR, and fetch again before pushing.
- **The consumer guide is the contract.** Adding, renaming or re-defaulting a
  workflow input, output or secret without the matching
  `docs/consumer-guide.md` row is a breaking change shipped silently.
  `test/consumer-contract.bats` holds the guide and the fixtures under
  `test/fixtures/consumer-min/` byte-identical — when it fails, both copies
  move together or neither does. A real consumer passes inputs of its own, so
  it is held to the fixture only where it must not diverge: its `ci.yml`
  trigger block, which is where a second docs rule (`paths-ignore`) would creep
  back in beside `check.yml`'s classifier.
- **Anything generic lives here, and a consumer only calls it.** That covers
  code (checks, runners, scanners, release scripts, test and build presets)
  and it covers the pipeline itself: which jobs run, in what order, behind
  which gates, and what they are called. A consumer keeps its own settings,
  allowlists, baselines and prompts, and thin callers of about 20 lines: the
  trigger, one `uses:` at the pin, its variables and secrets. If a change
  here needs a consumer to rename, reorder or rewrite jobs, the change is in
  the wrong place. When a consumer's copy of something is deleted, add a
  `no-copy` row to `packages/app-tooling/contract.json`, so the copy cannot
  come back.
- **Every PR tests everything it adds or changes, in the same PR.** That means
  the happy path, every error path and every branch a reviewer could ask
  about, and the PR description names the tests that cover the change. Every
  script gets its own test file with a case for each exit path (the rule
  below), every workflow
  rule gets a `test/workflow-shape.bats` or `test/consumer-contract.bats`
  assertion, and every package under `packages/` is gated at 100% lines,
  branches and functions, by its own target (`make test-app-tooling`,
  `make test-story-contract`, `make test-shard-runner`). A threshold is never lowered and no file
  is excluded from coverage to make a PR pass; if something truly cannot be
  tested, the PR says what and why.
- **Shell lives in `scripts/`, never inline in a workflow.** A `run:` block of
  more than a couple of lines is unshellcheckable, untestable and unreadable in
  a run log; give it a file under the matching `scripts/<area>/` and a bats
  test. Everything under `scripts/` is `shellcheck -x` clean under
  `set -euo pipefail`.
- **A long phase in a script runs between `group NAME` and `endgroup`**
  (`scripts/lib/common.sh`), named so a human knows it ("Boot simulator",
  "Install app on simulator"). `endgroup` times it: a `trace: NAME 12.3s`
  line on stderr, which `trace-run` reads from job logs, and a row of the
  step summary's Timings table ([`docs/forensics.md`](docs/forensics.md),
  "Where a job spends its time"). Groups do not nest, so a phase never opens
  one inside another script's (a verifier run inside the fastlane group has
  none), and neither goes in a function whose output a caller captures with
  `$(...)`: the markers are on stdout. The script's own test asserts the
  phase with `traced "$output" NAME` (`test/test_helper.bash`).
- **`set -e` does not reach everywhere, so a step that can fail there says
  so.** It does not stop on a failing `$(...)` inside a command's arguments
  or a `case` word, on a failure inside a function its caller reads through
  `$(...)`, or on the command feeding a loop through `< <(...)`. Read the
  value on a line of its own (`udid="$(workflows_sim_udid)"`), end a step
  inside such a function with `|| return` or `|| die "..."`, and list into a
  variable before looping over it. Each of these once let a script carry on
  with an empty value (`ios-simulator.sh`, `workflows_app_id`,
  `workflows_fingerprint`, `cancel-runs.sh`).
- **A required environment variable is checked with `require_env`, never a
  bare `${NAME:?}`.** The bare form exits with bash's own "parameter null or
  not set" line: no `::error::` annotation on the run and no word on where the
  value comes from. `require_env GH_REPO:owner/name TAG` (in
  `scripts/lib/common.sh`) names every missing or empty variable at once, each
  with its hint, and `require_uint NAME...` does the same for a non-negative
  integer. A positional `${1:?usage: ...}` and the `rm -rf "${dir:?}/..."`
  guard on a lower-case local stay as they are.
  `test/no-bare-required-variable.bats` fails on a new bare check.
- **Never pipe into `head`.** Under pipefail, `head` exiting after its lines
  kills a stage still writing with SIGPIPE, and the pipeline fails with 141:
  rarely below a pipe's 64 KiB buffer, almost always above it (it failed CI on
  #227), and behind an `|| true` the script carries on with an empty value
  instead. Take the first line with `| sed -n 1p` and the first three with
  `| sed -n 1,3p`: sed reads to the end, so nothing upstream is left writing.
  `test/no-pipe-into-head.bats` fails naming any pipe into `head` in a shell
  script under `scripts/`, `plugins/` or `packages/`.
  `grep -q` behind a pipe is the same trap, since it stops at the first match:
  give it a here-string (`grep -q word <<< "$text"`), or let it read to the end
  (`command | grep word > /dev/null`). shellcheck (SC2337) fails on it.
- **An EXIT trap is `at_exit COMMAND`, and the script then ends with `exit`.**
  macOS's `/bin/bash` 3.2 runs an EXIT trap after an unset variable (`set -u`)
  or a `${name:?}` has stopped the script with `$?` set to 0, and the script
  exits 0: a script that crashed reported success, on every Mac that ran it
  with that bash. `at_exit` (`scripts/lib/common.sh`; the plugin's scripts
  source `plugins/store-release/lib/at-exit.sh`, the same lines) keeps the
  status. It tells a clean end from that crash only by an `exit`, and it
  holds every bash to that, not only 3.2: the last command of a script that
  calls it is `exit`, and so is the end of a subshell that calls it, and one
  that is not fails its own tests on Linux as on a Mac. `test/exit-trap.bats` fails naming any `trap
  ... EXIT` under `scripts/`, `plugins/` or `packages/`, and any script that
  calls `at_exit` without ending in `exit`.
- **Never set a locale as a command prefix in shell code.** Write
  `env LC_ALL=C sort`, not `LC_ALL=C sort`: with the prefix, bash itself
  switches locale for the one command, and a Homebrew bash on macOS doing that
  inside `$(...)` or a pipeline now and then dies with SIGSEGV (status 139),
  reported as if the command had failed. `env` sets the variable in the
  command's own process, so bash never changes locale. The template learned
  this from an intermittent release-verification failure; its
  `scripts/shell-locale.test.mjs` is the guard.
- **Every script has its own test file, and that file runs it and covers
  every branch and exit path. No exceptions, no allowlist.**
  - **The file:**
    - `scripts/ci/x.sh` has `test/x.bats` (`test/ci-x.bats` when another script is also called `x`).
    - A Node script `scripts/lib/x.mjs` has `test/x.test.mjs`, under `make test-scripts`' 100% gate.
    - An app-tooling program, module or preset, `packages/app-tooling/src/bin/x.mts`, `src/lib/x.mts`, `src/presets/x.mts` or `src/expo/x.mts`, has `packages/app-tooling/test/unit/x.test.mts`; so does a Jest runtime file, `packages/app-tooling/expo/jest/**/x.cjs`. The committed `dist/` is `src/` compiled (`pnpm build`), and `test/unit/dist.test.mts` holds it.
    - A package's byte-identical copy of a script is tested by its original's own test plus `test/package-copies.bats`.
  - **What counts:**
    - A case in a shared suite (`plumbing.bats`, `fallback-gates.bats`) is welcome on top, but it is never the script's own test.
    - A file that only greps the script does not count.
  - **"It needs Xcode" is not an exception.** A script that needs Xcode, a simulator, CocoaPods, Gradle, an emulator, Maestro or a network is run against fakes of those tools on `PATH` that record their calls. `stub_cmd NAME [BODY]` in `test/test_helper.bash` writes one (`stub_calls NAME` reads back what it was called with); `test/app-launch.bats` and `test/native-ios-build.bats` show the larger cases. Eight scripts once sat on an allowlist as "cannot run from a test", and every one of them could.
  - **Where tests live:** in `test/`, not beside the script, because `scripts/` is what callers check out and what shellcheck lints.
  - **Enforced:** `test/script-coverage.bats` fails naming every script without its own test, and fails if an allowlist comes back.
- **Tests run in parallel, so each one stands alone.** `make test-unit` runs
  one bats job per core (about three minutes on an 18-core Mac), and CI does
  the same. A test uses its own `$BATS_TEST_TMPDIR`, never a fixed path
  another test also writes, and polls for a background process instead of
  sleeping a fixed time: a busy machine overruns any fixed wait. The poll is
  `wait_for SECONDS WHAT COMMAND...` (`test/test_helper.bash`), which fails
  the test naming what never came; a loop that counts its tries and then
  carries on lets the next assertion read a half-written file, and once read
  an empty Metro log on a machine where a background process took over ten
  seconds to start. A test that passes alone and fails in the parallel run is
  a broken test. On macOS the first run of every newly written executable is
  checked by the system one at a time across the whole machine (about 90 ms
  each, never in parallel), so a suite that writes many fakes queues behind
  itself, while a fake that is a link to an executable that already ran costs
  nothing. So a fake a test writes is made with `stub_cmd`, or written and
  then passed to `as_fakes` (`test/test_helper.bash`) instead of `chmod +x`:
  either turns it into a link to one read-only runner. Keep `chmod +x` only
  for a file the test later rewrites, copies or packs, which a link cannot
  stand in for. The machine setup tests' fakes link to
  `test/fixtures/fake-tool` the same way. Together these took the parallel
  suite on a Mac from about four and a half minutes to under two. A large
  input is built with one command (`awk 'BEGIN { for (...) print ... }'`),
  never a shell loop in the test body: bats runs a trap on every command
  there, so a 15,000-turn loop took 7.4 s where awk took 13 ms, and under the
  parallel run's load it was the suite's slowest test, at two minutes.
  `test/no-big-loops-in-tests.bats` fails on a loop of a thousand turns.
- **Every assertion ends in `|| fail "..."`** — bash 3.2 (macOS's
  `/bin/bash`) does not honour `errexit` for a bare `[[ ]]`, so an unguarded
  assertion cannot fail a test locally. `test/assertions-enforced.bats`
  enforces this.
- **A test that needs a tool `.mise.toml` pins opens with `require_cmd
  <tool>`, never `command -v <tool> || skip`.** A missing pinned tool is a
  broken setup: `require_cmd` (`test/test_helper.bash`) fails the test and
  names the fix, where the skip once let a shell without yq report green with
  every workflow shape and contract assertion skipped. A tool the toolchain
  does not pin (python3, curl, the claude CLI, mise itself) may still
  skip. `test/require-cmd.bats` enforces this.
- **Where the signing keys are, actions are pinned by commit SHA.**
  `build-ios.yml`, `build-android.yml`, `publish-store.yml` and the composite
  actions they call (`setup`, `native-key`) pin every third-party `uses:` to a
  full 40-character commit SHA with its release beside it
  (`actions/checkout@<sha> # v7.0.1`); resolve one with
  `gh api repos/<owner>/<repository>/commits/<tag> --jq .sha`. A moving tag
  there is code someone else can change between two runs, run in the job
  that holds the keys. Everywhere else stays on tags (`.github/zizmor.yml`
  says why). Dependabot moves the SHAs and their comments, the composite
  actions included; `test/workflow-shape.bats` fails naming the file and line
  of any tag pin, and `scripts/integration/run.sh` substitutes the artifact
  actions for act at every ref the workflows name. Every checkout in those
  three workflows sets `persist-credentials: false`, the consumer's included:
  no step there talks to a git remote with the checkout's token, so none is
  left for the signing steps to find (and zizmor, which cannot read a
  checkout's version from a SHA, has no `artipacked` finding to ignore).
- **Tool versions live in `packages/app-tooling/versions.json`**, the only
  file a tool or platform version is edited in. The one other pinned list is
  the npm packages an app takes, in
  `packages/app-tooling/sync/dev-dependencies/package.json`, which Dependabot
  moves. lefthook is in both, and Biome, oxlint and TypeScript are also
  app-tooling's own `devDependencies`; tests hold each pair equal, so Dependabot's
  bump fails until `versions.json`, or app-tooling's `package.json` and lockfile,
  move in the same pull request. `node scripts/self/render-versions.mjs --write`
  generates `scripts/lib/versions.sh` (and its package copy) and the `[tools]`
  block of `.mise.toml`, between its `# versions:start` / `# versions:end`
  markers, from it; never edit those by hand. The workflow input defaults that
  mirror a pin stay hand-written and move in the same change.
  `make check-version-pins` fails on a generated file that has drifted and on a
  default that disagrees. Each exact tool also names its `release`
  (the GitHub repository and tag prefix), so `make check-dependency-age` can
  hold it to the age limit: Dependabot never moves these.
- **A workflow's permissions feed a generated table.**
  `packages/app-tooling/caller-permissions.json` holds, for each reusable
  workflow, the least a calling job must grant, and an app's `Contract` job
  reads it. A change to any `permissions:` block under `.github/workflows/`
  needs `node scripts/self/render-caller-permissions.mjs --write` in the same
  change; a job that inherits its caller's token (no block at either level,
  today only `build-prepare.yml`) has its needs written by hand in that
  script's `INHERITED`. `make test-scripts` fails while the table is stale
  (CONTRIBUTING.md, "A change to a workflow's `permissions:`").
- **Jobs check this repo out into `.workflows/`** via `job.workflow_repository` /
  `job.workflow_sha`, and reference everything through `$WORKFLOWS_DIR`. Never reference
  a path under `scripts/` or `.github/actions/` from a consumer-visible
  interface.
- **Permissions start at `contents: read`** at the top of a workflow; a job
  that needs more declares the extra scope *and* re-declares `contents: read`,
  because a job-level `permissions:` block replaces the top-level one rather
  than extending it. The one exception is `build-prepare.yml`, which has no
  block at any level: a `permissions` block anywhere in a called workflow
  replaces the *caller's* grant too, and that job must take the caller's
  `contents: write` / `actions: read|write` as given (v0.6.2; the shape test
  holds both halves).
- **A change to `build-prepare.yml`, `build-android.yml` or the scripts
  they run gets `make test-smoke-local` before the PR.** No gate in this repo
  executes those workflows - they only run inside a consumer - and v0.6.0
  broke every consumer's internal release with `make check` green. (The one
  reusable workflow a gate here does execute is `pr-store-notes.yml`: the
  `Store notes` job in `self-ci.yml` runs it against the template in a
  dry run on every change, and `self-publish.yml` runs it again before `v0`
  moves - see `self-store-notes.yml`.) The smoke
  runs the Linux jobs for real in the sealed integration harness, against the
  template, on the working tree: no push, no GitHub. A change that reaches
  `build-android.yml` or what it runs gets `make test-smoke-local-android` too:
  about 25 minutes warm, amd64 under emulation with an Android SDK the harness
  provisions once (it asks before accepting the SDK licences). It cannot see
  the token a called workflow really receives, tag rules, or macOS; for those,
  push a throwaway caller on a `scratch/*` branch and read the job's "Set up
  job" log before merging
  (CONTRIBUTING.md, "Running the release pipeline locally").
- **Conventional commits with a closed scope enum**
  (`commitlint.config.mjs`): `actions app-tooling checks ci dependencies docs e2e lib native ota
  release self shard-runner story-contract test tooling web workflows`. Squash merges take the PR title as
  the commit message, so `pr-title.yml` lints the title too.
- **Releases are automatic.** release-please keeps the release PRs,
  `self-release.yml` tags a merged one once its code passed the integration
  scenarios (`scripts/self/release-tested.sh`), and `self-publish.yml`, at that
  tag, publishes it or re-points the moving `v0`/`v0.<minor>` tags through
  `scripts/self/tag-major.sh`; never move a tag or edit a version by hand.
  Each release PR it opens carries two CI runs: a red `pull_request` run that
  GitHub creates for a `GITHUB_TOKEN`-opened PR and never gives a job, and a
  green `workflow_dispatch` run that `scripts/release/dispatch-release-pr-ci.sh`
  starts on each release PR's branch. `self-release.yml` does this through
  `pr-release.yml`, the reusable workflow consumers call, from the same
  commit. The green one is the signal. release-please opens the PR with the
  first token it has, in this order: an App token, minted when both
  `RELEASE_TAGGER_APP_ID` and `RELEASE_TAGGER_APP_PRIVATE_KEY` are set (the
  guarded step in `pr-release.yml`), then the `RELEASE_PLEASE_TOKEN` secret,
  then `github.token`; `self-release.yml` passes all three secrets. The red
  run is the `github.token` case only: a PR opened by the App or with
  `RELEASE_PLEASE_TOKEN` gets a real `pull_request` run beside the dispatched
  one.
  There are four release PRs, one per component - the workflows,
  `app-tooling`, `story-contract` and `shard-runner`
  (`separate-pull-requests`) - and each bumps
  `.release-please-manifest.json`. `always-update` in
  `release-please-config.json` rebuilds every open one on each push to
  `main`, so merging one never leaves the others conflicting. Each rebuild is a
  force push, which dismisses an approval: approve a release PR right
  before merging it. Each package has its own publish job in
  `self-publish.yml`, run at its component's tag: `publish-app-tooling`, `publish-story-contract` and
  `publish-shard-runner`. Each runs the package's tests again, so a merge that
  skipped or bypassed the release PR's CI still cannot publish untested code:
  `make test-app-tooling` and `make test-fastlane` for `app-tooling`,
  `make test-story-contract` for `story-contract`, `make test-shard-runner` for
  `shard-runner`. `publish-app-tooling` also checks that the caller permissions
  table the package ships (`caller-permissions.json`) is what the workflows
  generate (`node scripts/self/render-caller-permissions.mjs --check`). Each
  job then packs its package once (`scripts/self/pack-app-tooling.sh`), attests
  that tarball with `actions/attest-build-provenance`, and publishes that same
  tarball to GitHub Packages. `npm publish --provenance` is not an option: it
  signs only for registry.npmjs.org.

  The chain, end to end:

  ```mermaid
  sequenceDiagram
    autonumber
    participant main as main
    participant rel as self-release.yml
    participant pub as self-publish.yml
    participant pr as release PR branch
    participant ci as self-ci.yml
    participant tags as tags and packages
    main->>rel: push to main
    rel->>rel: pr-release.yml picks a token, the App token when both RELEASE_TAGGER secrets exist, else RELEASE_PLEASE_TOKEN, else GITHUB_TOKEN
    rel->>pr: release-please opens each release PR, or rebuilds it on this main (always-update)
    rel->>ci: dispatch-release-pr-ci.sh starts self-ci.yml (ci-workflow) on each PR branch
    ci-->>pr: the green dispatched run is the signal
    Note over pr: the pull_request run GitHub creates for a GITHUB_TOKEN-opened PR gets no job and is noise
    pr->>main: squash merge
    main->>rel: push to main
    main->>main: self-integration.yml runs both sets on the push, the default one in two halves
    rel->>rel: release job (release-tested.sh) tags nothing until the merged code passed both sets
    main->>rel: the end of that run starts self-release.yml again, so a release that waited goes out
    rel->>tags: release job makes the tag and its release on the merged commit
    rel->>pub: release job starts self-publish.yml at the tag
    rel->>pr: each other component's open release PR is rebuilt on the new main, manifest included
    rel->>pr: mark job sets the status Release / Tested on main on each open release PR
    pub->>pub: vX.Y.Z, store-notes job runs pr-store-notes.yml against the template, dry run, from that commit
    pub->>tags: vX.Y.Z, major-tag job moves v0 and the minor tag to that commit, only after that dry run passed
    pub->>pub: app-tooling's tag, publish-app-tooling job runs make test-app-tooling and make test-fastlane
    pub->>pub: publish-app-tooling job checks the caller permissions table is current (render-caller-permissions.mjs --check)
    pub->>tags: publish-app-tooling job packs the npm package, attests the tarball, publishes that tarball, only after those tests and that check passed
    pub->>pub: story-contract's tag, publish-story-contract job runs make test-story-contract
    pub->>tags: publish-story-contract job packs, attests and publishes that tarball, only after that test passed
    pub->>pub: shard-runner's tag, publish-shard-runner job runs make test-shard-runner
    pub->>tags: publish-shard-runner job packs, attests and publishes that tarball, only after that test passed
  ```

- **No vague abbreviations, anywhere a human reads.** Write the word:
  identifiers, organisation, credentials, repository, configuration,
  environment. This applies to prose, plans, commit messages, comments and
  names alike. Keep an abbreviation only when it is the industry's own name
  for the thing (App Store Connect's `ASC_`, OTA, 2FA, API, JSON, CI, CD) and
  expand an uncommon one on first use. A prefix made of the family's initials
  was rejected for exactly this reason; so was "ids" for identifiers in a
  status message.
- **A make target is named for what it checks or does, never after the tool
  that does it.** `check-ci`, not `zizmor`; `check-spell`, not
  `typos`. A tool's name tells a reader nothing
  until they already know the tool. It belongs in the `##` description, where
  `make help` shows it beside the name. `test/docs-contract.bats` fails on a
  target named after a tool pinned in `.mise.toml`.
- **Workflow files carry their stage in the name.** GitHub reads only the top
  level of `.github/workflows/`, so the prefix is the only grouping there is:
  `check-` (or `check.yml`) runs static gates on every change and never runs a
  test, `test-` runs test suites, `build-` makes artifacts, `publish-` ships to
  a store, a release, OTA or badges, `pr-` hooks pull request events, and
  `self-` is this repository's own CI. The display name is the file stem in
  words (`publish-ota.yml` is "Publish OTA"). A new workflow takes one of these
  (`test/workflow-shape.bats` fails otherwise). Renaming a callable workflow
  breaks every consumer: commit it as `feat(workflows)!:` with a
  `BREAKING CHANGE:` footer naming old and new, and open the template PR that
  follows it at the same time. The same PR updates every reference, not just
  the ones spelled `.yml`: `uses:` paths, test loops over workflow names, the
  consumer guide's headings and the anchors that point at them, `contract.json`
  toggles, fixtures, diagrams, and prose. Before pushing, `git grep` the old name
  without its suffix; only `CHANGELOG.md` and `docs/superpowers/` may still
  hold it.
- **Docs and diagrams ship in the same PR as the change, never as a
  follow-up.** Any change to a name, input, output, job, file, flow, count or
  default updates every doc that describes it, in the same PR: prose, tables,
  README and AGENTS.md, and every diagram (mermaid blocks, ASCII drawings in
  code fences, SVGs under `docs/assets/`). Before pushing, `git grep` each
  thing the diff renamed or changed, spelled every way a reader would meet it
  (with and without `.yml`, the display name, the job name), and read each
  diagram that shows the part you touched; a diagram that still draws the old
  flow is drift even when no text search finds it. The PR description names
  the docs it updated, or says why none needed to change. Mechanically
  enforced on top: adding or removing a `##`-documented make target without
  updating the command table above is a hard failure, and so is a
  `<!--count:...-->` marker that disagrees with the tree
  (`test/docs-facts.bats`; the counts that grow with ordinary PRs are round
  floors, `1800+ tests`, which hold until the count crosses the next step).

## Rules every app of the family follows

The rules above are for this repository. These are the ones its checks enforce in
an app, written once here so an app's own `AGENTS.md` can link to them and keep
only what is specific to it. Each names the program in `@blinkbitcoin/app-tooling`
that holds the rule, and the section of the app's `app-tooling.json` that tunes it.

- **Every source file has its own sibling test, and that file alone covers it at
  100%.** `foo.mjs` has `foo.test.mjs` and `Foo.tsx` has `Foo.test.tsx` (a `.ts`
  module may use `.test.tsx`), in the same directory. A directory-wide test file,
  a `__tests__/` directory, or a module's tests living in a caller's test file does
  not count, even when global coverage is 100%. The one exception is a route
  directory whose files a router loads as routes (expo-router's `src/app/`): a
  route's test mirrors its path under a directory the app names (`mirror` in the
  config), such as `src/__tests__/app/`. Check a module with its own test alone:
  `node --test --experimental-test-coverage --test-coverage-include=<file>.mjs
  <file>.test.mjs`, or `jest <file>.test.tsx --coverage
  --collectCoverageFrom=<file>.tsx`. `check-test-siblings` (rules in the
  `testSiblings` section: `sources`, `exclude`, `mirror`) fails naming every file
  without one. **No exceptions, no allowlist**: a module that needs a device, a
  simulator, a native build or the network is tested against fakes of them, and the
  check fails if an allowlist comes back. A shell script is held to the same rule,
  with its test named after it and running the script against fake tools on `PATH`
  (the rule for scripts above).
- **Global coverage is not enough.** It says every line ran somewhere, not that its
  own test ran it; the sibling rule closes that gap, so deleting a caller's test
  never silently uncovers the module it used. The shared Jest preset holds coverage
  at 100% lines, branches, functions and statements, and a file with nothing to
  assert goes in the app's `coveragePathIgnorePatterns` **with a one-line reason**;
  an entry without one is not mergeable, and a native module's TypeScript wrapper
  does not qualify just because the native half is Swift or Kotlin.
  `check-coverage-empty` also fails on any file with zero statements, so a
  re-export barrel cannot lift the number while testing nothing; one kept under
  `coveragePathIgnorePatterns` still has its sibling test, pinning what it
  re-exports.
- **A script's command-line entry is `main(argv, io)`**: an exported function that
  returns the exit code and is tested in-process. The entry itself is only an
  `import.meta.main` guard that sets `process.exitCode` from `main`, which one
  subprocess run per script covers.
- **Tests are silent.** `console.error` and `console.warn` during a test fails it
  (the shared Jest preset's guard, in every project). A console line is usually a
  missing `await waitFor`, not a logging need; a deliberate one opts out with
  `allowConsole(method, matcher)` from
  `@blinkbitcoin/app-tooling/expo/jest/console`, or by spying on the method.
- **Worktrees under `.claude/worktrees/` are not the checkout.** Claude Code puts
  whole checkouts there, `node_modules` included, so every tool that walks the tree
  excludes the directory itself (Jest and Metro anchored to the root, since a
  worktree's own root is under it too). The same goes for `.workflows/`, where every
  CI job checks this repository out. A new tool adds its entry;
  `check-ignored-directories` holds the existing ones, and the Expo presets already
  carry them.
- **Every control, text input and image has an accessible name**: visible text or
  a translated `accessibilityLabel`, or a decorative mark (`accessible={false}`) on
  what says nothing. It is what a screen reader reads and what an E2E flow finds an
  element by. The oxlint preset's `a11y/accessible-name` holds it (the plugin is
  `src/presets/oxlint-a11y.mts`); the app's own components go in `createOxlintConfig`'s
  `a11y` option, and a file not yet done in an `overrides` entry that only shrinks
  (`docs/consumer-guide.md`, "Accessible names").
- **Workflow files carry their stage in the name** (the rule above), and an app's
  callers use the same prefixes: `ci.yml` and `ci-*.yml` run on every change and
  display as `CI` / `CI / ...`; `cd-*.yml` make releases and deploy, and display
  as `CD / ...`; `pr-*.yml` hook pull request events (a title edit, a close) and
  display as `PR / ...`. `check-workflow-names` fails on a workflow without the
  prefix and the matching display name.
- **A make target is named for what it checks or does** (the rule above), enforced
  in an app by `check-make-target-names`: it fails on a target with a word that names
  a tool pinned in `.mise.toml` or a package in `package.json`. A `setup-` target
  installs the tool it names, and any other exception needs an entry in the
  `docs.allowTargetNames` section of `app-tooling.json`, target to reason.

## Testing map

| Layer | Where | Run with |
|---|---|---|
| Pure bash scripts, one test file each | `test/<name>.bats` | `make test-unit` |
| The Node scripts under `scripts/`, one test file each, 100% lines, branches and functions | `test/<name>.test.mjs` | `make test-scripts` |
| The Ruby lanes every app imports: helpers, promotion logic, the recorded arguments replayed against the real fastlane actions, and the package Fastfile loaded by real fastlane; SimpleCov holds the Fastfile and `lanes/*.rb` at 100% lines and 99% branches (`fastlane/test/simplecov_start.rb`, report in `.coverage/fastlane/`) | `packages/app-tooling/fastlane/test/lanes_test.rb` | `make test-fastlane` (CI's `Unit / Ruby`) |
| The store-release plugin: marketplace and manifest shape, the skills' paths through `${CLAUDE_PLUGIN_ROOT}`, and each skill's offline suite | `test/store-release-plugin.bats`, `plugins/store-release/skills/*/tests/run.sh` | `make test-unit` |
| Workflow and action shape (inputs, permissions, step names) | `test/workflow-shape.bats`, `test/actions-shape.bats` | `make test-unit` |
| The Linux release jobs, executed for real (Prepare, Android) | the `build-prepare` and `publish-internal` integration scenarios | `make test-smoke-local`, `make test-smoke-local-android` |
| The integration harness: the sealed network, the run lock, the fakes' start, the package proxy's recording network, the fixture consumer's pin and the check of what no fake served or declared, against a fake Docker; the second run that fetches a download this machine lacks, against a fake harness; the resolver sink over real sockets; the package proxy's record and replay, over real sockets and TLS; the fake GitHub against real bare repositories and the real git, over TLS; the snapshot of the working tree against a real repository, its state byte-identical after; the action mirror against a fake git; and the fixture consumer's pin, through the real fix-tooling-pin with pnpm faked | `test/integration-run.bats`, `test/integration-run-or-record.bats`, `test/integration-resolver-sink.test.mjs`, `test/package-proxy.test.mjs`, `test/fake-github.test.mjs`, `test/integration-snapshot.bats`, `test/integration-mirror-actions.bats`, `test/integration-consumer.bats` | `make test-unit`, `make test-scripts` |
| The workflow scenarios, executed for real under act on a sealed network | `test/integration/scenarios/<name>/` via `scripts/integration/run.sh` | `make test-integration`; on every push to `main` and nightly (`.github/workflows/self-integration.yml`, from the recording store, a push downloading what it lacks) |
| The consumer contract: guide ↔ fixtures ↔ `contract.json` ↔ the workflows | `test/consumer-contract.bats`, `test/contract-program.bats` | `make test-unit` |
| The app-tooling programs and modules at 100% lines, branches and functions: the contract checker's rules (including a consumer's make-ci gate set against CI and the lane secret names), `contract.json` against `contract.schema.json` and its profiles against the workflow files, the tool-version check, the store notes generator and its LLM adapters, and each program's flags, messages and exit codes; then the packed package installed, its programs run and its modules loaded and type-checked as an app has them | `packages/app-tooling/test/{unit,e2e}/*.test.mts` | `make test-app-tooling` |
| `@blinkbitcoin/story-contract` (TypeScript, its own lockfile): Biome and oxlint, `tsc`, and its unit and end-to-end suites at 100% lines, branches and functions over `src/` and `runtime/`, and its virtual phone (`src/jest`) in Jest as both phones and the page of an app's web build (`src/web-app`) in Jest on jsdom, also at 100% | `packages/story-contract/test/{unit,e2e}/**/*.test.mts`, `packages/story-contract/test/{jest,web-app}/**/*.test.{ts,tsx}` | `make test-story-contract` |
| `@blinkbitcoin/shard-runner` (TypeScript, its own lockfile): Biome and oxlint, `tsc`, its unit suite at 100% lines, branches and functions over `src/`, and the packed package installed, run and type-checked as an app has it | `packages/shard-runner/test/{unit,e2e}/*.test.mts` | `make test-shard-runner` |
| Each preset (`presets/`, `expo/`) against the template: the template's file as it is and the file it becomes, evaluated under the same stand-ins and compared (lefthook through the real `lefthook dump`); the guide's examples are those files | `packages/app-tooling/test/unit/*.test.mts` | `make test-app-tooling` |
| Failures at the contract boundary carry a fix, not just a cause | `test/contract-errors.bats` | `make test-unit` |
| Hooks, the hook environment and the docs command table | `test/hooks.bats`, `test/git-env.bats`, `test/docs-contract.bats` | `make test-unit` |
| That every zizmor command here names its policy with `--config` | `test/zizmor-config.bats` | `make test-unit` |
| That a test needing a pinned tool fails without it rather than skipping, and `require_cmd` itself | `test/require-cmd.bats` | `make test-unit` |
| The checkable facts in the docs (counts, job lists, action pins) | `test/docs-facts.bats` | `make test-unit` |
| That every script has its own test file that runs it, with no exceptions | `test/script-coverage.bats` | `make test-unit` |
| `pr-store-notes.yml` executed for real against the template, in a dry run, and its `section` output checked | `.github/workflows/self-store-notes.yml`, `scripts/self/check-store-notes-section.sh` | every PR (`self-ci.yml`), and before `v0` moves (`self-publish.yml`) |
| The family end to end, against a real consumer | `.github/workflows/self-smoke.yml` | weekly, and on `workflow_dispatch` |
| The age limit on every pinned development dependency and tool, against the npm registry and GitHub releases | `.github/workflows/self-dependency-age.yml` (`make check-dependency-age`); the program's own suite is `packages/app-tooling/test/unit/check-dependency-age.test.mts` | weekly, and on `workflow_dispatch` |

**Nothing here checks out a consumer, except to run a workflow against it.**
The suite reads this repository and its fixtures (`test/fixtures/consumer-min`
and `test/fixtures/consumer-bare`) only. Three workflows check a consumer out.
`self-smoke.yml`, weekly and on dispatch, calls `check.yml`, `test-unit.yml`,
`test-e2e.yml`, `build-prepare.yml` and, unsigned on every run, `build-ios.yml` (the one macOS-only
workflow nothing else runs) against the template (a dispatch naming another repository runs the first
three against it and skips the last two, which pass the template's identifiers),
and all five again against `react-native-mobile-template-bare`, a bare
React Native test app in the same owner, with its own identifiers (a dispatch
naming another repository, or `bare=false`, skips it); the two unsigned iOS
builds bill about 250 macOS minutes a week (16 to 21 minutes for the
template's, 5.5 for the bare app's, at the 10x macOS rate),
so a change that breaks the family end to end shows there and not first in an
app. `self-integration.yml`, on every push to `main`, nightly and on dispatch, runs the integration
scenarios against the template at the commit `test/integration/consumer.json`
pins, with this tree's app-tooling, every outside host faked and every
download replayed or, on a push that needs a new one, recorded, so a template that moves on cannot turn it red. The store notes dry run, on every PR, tests this
repository's `pr-store-notes.yml` against the template's `main`, not the
template against a rule: the generator it runs is this repository's own
`gen-store-notes`, and a red dry run from a broken setup on that `main` (its store
metadata, its prompt addendum) is a deliberate trade, because the template is where every release here
is first executed. A consumer is held to the contract by its own
`Contract` job, against the version of this repository it calls, and it is the
consumer's PR that fails when it drifts - see "The contract check" in
`docs/consumer-guide.md`. A rule that spans this repository and its consumers is
a `contract.json` requirement, never a test here that reads another
repository's checkout.

## Where to look next

- What consumers may call, and with what: [`docs/consumer-guide.md`](docs/consumer-guide.md).
- Why a cache missed: [`docs/cache-keys.md`](docs/cache-keys.md).
- What a failed E2E run leaves behind, and where a job spent its time: [`docs/forensics.md`](docs/forensics.md).
- Runner labels, macOS billing, KVM and disk: [`docs/runners.md`](docs/runners.md).
- Contributing workflow and PR expectations: [`CONTRIBUTING.md`](CONTRIBUTING.md).
  Vulnerability reports: [`SECURITY.md`](SECURITY.md).
