# Contributing

Start with [`AGENTS.md`](AGENTS.md) — it has the folder map, the full command
table and the rules CI enforces. This file covers the workflow around a change.

## Setup

```sh
mise trust && mise install   # node, pnpm, ruby, shellcheck, actionlint, zizmor, gitleaks, bats, yq, jq, typos, lefthook, act, semgrep, typescript, biome, oxlint, packer
make setup-hooks                   # install the git hooks (once per clone, see below)
make check                   # verify the toolchain by running every gate
```

`make setup-hooks` installs into `.git/hooks`, which a `git worktree` **shares with
the main checkout**. So it is one command per clone rather than per worktree,
and running it from a topic worktree makes these hooks live in every worktree
of that clone — including the main one. `mise exec -- lefthook uninstall`
reverses it.

There is no root `package.json` and nothing to `npm install` by hand: every tool
comes from `.mise.toml`, and the hooks call them through `mise exec --` so a hook
and CI run the same pinned binary. The exceptions are commitlint, which npx
fetches on demand with the same invocation `scripts/checks/commits.sh` uses in
CI, and `packages/story-contract` and `packages/shard-runner`, whose own
dependencies `make test-story-contract` and `make test-shard-runner` (parts of
`make check`) install with pnpm.

## Branching

- Branch off `main`, one logical change per branch. `main` is protected;
  nothing lands except by pull request.
- **Work in a worktree**, not by switching branches in the shared clone:
  `git worktree add ../shared-workflows-<topic> -b <branch> origin/main`.
  Several sessions share the main checkout, and a commit made there lands on
  whatever branch someone else left checked out.
- **Start from the current `origin/main`**, not a local `main`: `git fetch
  origin`, then `git rev-list --count HEAD..origin/main` must print `0` before
  you review or change anything (AGENTS.md, "Prove the checkout is current").
- Name the branch for the change (`ci/hooks-and-hygiene`, `fix/metro-prewarm`).
- Rebase on `main` rather than merging it back in; the squash merge discards
  the branch history anyway.
- **Several dependent pull requests go through `gh stack`** (the
  [`github/gh-stack`](https://github.com/github/gh-stack) GitHub CLI
  extension), never hand-stacked branches kept in line with manual rebases. One
  branch per reviewable change, each based on the one below it; `gh stack`
  owns the restacking after a review comment lands in the middle, and writes
  the "part N of M" navigation into each pull request body. A hand-stacked
  chain loses that: the rebase after every change to a lower branch is manual,
  a missed one silently puts a reviewed commit back into the next pull
  request's diff, and the reviewer has no way to see where in the stack they
  are.

## Commits and PR titles

Conventional Commits with a closed scope list, enforced by `commitlint` in the
`commit-msg` hook and again on the PR title by `pr-title.yml`:

```
<type>(<scope>): <subject>
```

Scopes: `actions app-tooling checks ci dependencies docs e2e lib native ota release self shard-runner story-contract test
tooling web workflows` (`commitlint.config.mjs` is the source of truth).

Pull requests are **squash-merged**, so GitHub uses the **PR title** as the
commit message on `main` — and release-please reads those messages to decide
the next version and write the changelog that consumers read before moving
their pin. Mark breaking changes with `!` (`feat(workflows)!: ...`) or a
`BREAKING CHANGE:` footer, and say in the PR body what a consumer has to change.

## Before you push

```sh
make check   # check-ci (shellcheck, actionlint, zizmor), test (bats, the packages, story-contract, shard-runner, the Node scripts, the Ruby lanes), check-version-pins, check-tool-versions, check-spell (typos), check-secrets (gitleaks)
```

The `pre-push` hook runs exactly that, and `pre-commit` runs a faster subset on
staged files (shellcheck, actionlint and zizmor when anything under `.github/`
is staged, typos, gitleaks over the staged diff). They are a safety net, not a substitute: `self-ci.yml` runs the same
gate on every PR. Escape hatches exist for genuinely broken tooling
(`git commit --no-verify`, `LEFTHOOK=0 git push`), and personal additions go in
a gitignored `lefthook-local.yml` rather than in `lefthook.yml`.

### Where the time goes

`make check` and `make test` time every recipe line of every gate and every
test, and end by printing the wall clock, each target's share of it, the 20
slowest tests and the 20 slowest suites. Each run lands in `.timing/<run>/`
(gitignored, named by its start time): `targets.jsonl`, a line per timed recipe
line from `scripts/self/time-step.mjs`; bats' `report.xml` and node's
`test-app-tooling.xml` and `test-scripts.xml`, JUnit with each test's time; and the
report's own `timing.json`, every suite included. `.timing/latest` points at the
last run reported. A gate that fails stops make before its report, and that is
when you want it: `make report-timing` prints the newest run, and
`node scripts/self/timing-report.mjs .timing/<run>` any other. In CI every
self-ci job that runs make writes the same report into its job summary and
uploads its `.timing/` as the `timing-<job>` artifact, kept 14 days; the bats
suite runs as three jobs side by side (`scripts/self/test-group.sh` puts each
file in the group of the script it tests), each uploading
`timing-tests-<group>`, and `TEST_UNIT_GROUP=<group> make test-unit` runs one
group locally. The report
is advice, never a gate: it cannot fail `make check`, the pre-push hook or a CI
job.

### Dependency age

What this repository pins may lag a newer release by at most 90 days: the npm
packages an app takes (`packages/app-tooling/sync/dev-dependencies/package.json`),
app-tooling's own `devDependencies`, and the tools in `versions.json` (its
tools table, node and pnpm by their major, which goes stale once a newer
major is out, an LTS one for node; the mise tools with a version of their
own; Maestro), all
development dependencies (an app also runs the check over its runtime
`dependencies`, at 30 days, weekly through `check-dependency-age.yml`). A newer patch counts once it is a day old, and a
newer minor or major once it is 7 days old: the cooldowns Dependabot keeps. Dependabot only proposes a bump and never moves
`versions.json`, so `make check-dependency-age` is the enforcement: it reads
the publish dates from the npm registry and GitHub releases, prints each pin
past its limit with the newer release, and fails. It needs the network, so it
is not part of `make check`; `self-dependency-age.yml` runs it weekly and on
dispatch. A pin held back on purpose is a `dependencyAge` exception in
`app-tooling.json` at the root, with its reason, and a `version` and an `until`
day so it cannot outlive the reason (Ruby 3.3 is held there today).

### A new script needs a test file of its own

Every script has its own test file, named after it, that runs it and covers
each of its exit paths:

| Script | Its test |
| --- | --- |
| `scripts/ci/check-ci.sh` | `test/check-ci.bats` |
| `scripts/e2e/env-publish.sh` | `test/e2e-env-publish.bats` (`scripts/release/env-publish.sh` has `test/release-env-publish.bats`) |
| `packages/app-tooling/src/lib/env-validate.mts` | `packages/app-tooling/test/unit/env-validate.test.mts` (`make test-app-tooling`, 100% gate) |
| `packages/app-tooling/src/bin/check-tool-versions.mts` | `packages/app-tooling/test/unit/check-tool-versions.test.mts` |
| `packages/app-tooling/src/lib/pin.mts` | `packages/app-tooling/test/unit/pin.test.mts` |
| `packages/app-tooling/src/presets/oxlint.mts` (an Expo preset) | `packages/app-tooling/test/unit/oxlint.test.mts` |
| `packages/app-tooling/expo/jest/mocks/expo-updates.cjs` | `packages/app-tooling/test/unit/expo-updates.test.mts` |
| `packages/app-tooling/checks/generated.sh` (a copy) | the original's `test/generated.bats`, plus `test/package-copies.bats` |

A case in a shared suite such as `plumbing.bats` or `fallback-gates.bats` is
fine on top, but it is never the script's own test: when the suite changes,
the script silently loses its coverage, and a reader looking for a script's
contract should find it in one file. Tests sit in `test/` rather than beside
the script because `scripts/` is what callers check out and what shellcheck
lints.

`test/script-coverage.bats` fails naming every script under `scripts/` or
`packages/` without such a file. It started as a check that some
test runs each script, which is how sixteen scripts came to have coverage at
all — three of them in the `setup` action, on the path of every job of every
workflow — and now asks for the script's own file.

"Executed" means a test runs it, not that a test mentions it. Ten scripts were
named only by tests that read their source — a grep for a pattern, an assertion
about a comment — which reads as coverage in a listing while asserting nothing
about behaviour.

There is no allowlist and no exception. A script that needs Xcode, a
simulator, CocoaPods, Gradle, an emulator, Maestro or the network runs against
fakes of those tools on `PATH` that record how they were called. The fakes
return what the case needs, and the test asserts the arguments, the outputs and
every error path. `test/app-launch.bats` and `test/native-ios-build.bats` show
the pattern.

An allowlist used to excuse eight scripts as "cannot run from a bats suite":
the native builds, the Maestro runners and Metro. Every one of them could.
`test/script-coverage.bats` now fails if an allowlist comes back.

The packages are TypeScript, each held at 100% lines, branches and functions by
its own target: `make test-app-tooling`, `make test-story-contract` and
`make test-shard-runner`. Apps install them from a commit, where nothing is
built, so `dist/` is committed: change `src/`, run `pnpm build` in the package
and commit `dist/` with it, or its suite fails.

Each app-tooling program's command-line entry is a `main(argv, { ... })` that
takes its streams, environment and filesystem as arguments and returns the exit
code, so every flag, message and exit path is a `node:test` case in-process; one
case per program also runs the file as a real child process, which node's
coverage follows. Never lower a threshold, exclude a file or add a coverage
ignore comment to make a change fit; if a line truly cannot be tested, the PR
says which and why.

### Numbers in the docs

A count in a doc — how many scripts, how many tests — is marked so a test can
check it:

```markdown
<sub><!--count:scripts-->200<!--/count-->+ scripts · <!--count:tests-->3300<!--/count-->+ tests</sub>
```

`test/docs-facts.bats` derives each one from the repository and fails when they
disagree. The counts ordinary PRs grow (`tests` in steps of 100, `scripts`,
`shell-scripts` and `bats-files` in steps of 10) are claimed as a round floor
followed by `+`: the claim holds while the real count is at most one step above
it, so it only needs a bump when a PR crosses the next step. Exact counts on
the same line made any two open PRs that added a test conflict once either
merged. Every other count is exact. The numbers above are made up: a marker inside a fenced block is an
example, and the extractor strips fences before it looks. HTML comments do not render, so the docs read normally. An unmarked
number is not checked — marking one is how you opt in — but the counts the
README leads with are marked and a case fails if a marker disappears.

The same file holds job lists to `yq '.jobs[].name'` and any
`owner/action@vN` a doc names to the version the workflows really pin (for a
commit SHA pin, the major of its `# vX.Y.Z` comment). Both
were wrong when it was written: the `Contract` job was in no table, and the
guide quoted `create-github-app-token@v2` where the workflows pin `@v3`.

### How consumers are held to the contract

This repository never checks out a consumer to check it against a rule, in
CI or in a test. (The store notes dry run in `self-store-notes.yml` checks the
template out to execute this repository's `pr-store-notes.yml`, not to judge
the template.) The direction is the other way round: each consumer's `check.yml` run starts with a
`Contract` job, which reads [`packages/app-tooling/contract.json`](packages/app-tooling/contract.json)
from the exact version of this repository that consumer calls and checks the
consumer against it. A consumer that has drifted fails **its own** PR, and a
change here is never red because of the state of some consumer's `main`.
"The contract check" in [`docs/consumer-guide.md`](docs/consumer-guide.md#the-contract-check)
has the diagram.

That puts a rule that spans repositories in one of two places:

- **A requirement in `contract.json`**, checked by
  `packages/app-tooling/src/bin/check-contract.mts`. That covers package scripts,
  files, lanes, the rule that `make ci` and CI run the same gates in both
  directions, and the rule that the lanes read only the `APP_REVIEW_*` names
  `publish-store.yml` passes. Its tests use in-memory fixture consumers,
  aligned and misaligned.
- **The consumer's own tests**, when the consumer ships a copy of a script
  from here (`resolve-version.sh`, `build-info.sh`). Its CI has this repository
  checked out at `$WORKFLOWS_DIR`, so it compares its copy with ours.

`test/consumer-contract.bats` binds `contract.json` to the workflows here: every
script a checks or unit step runs has a requirement, gated on that step's input.

### Running the release pipeline locally

`make check` cannot execute a reusable workflow, and the PR's CI executes only
one: `pr-store-notes.yml`, in a dry run against the template
(`self-store-notes.yml`, the `Store notes` jobs). The build and publish
workflows only ever run inside a consumer. v0.6.0 shipped a Prepare job
that exited 127 on every consumer's next push with every gate green. Before a
change to `build-prepare.yml` or `build-android.yml` goes out, run the
Linux half of a consumer's internal release here, through the sealed
integration harness ([decision 0027](docs/decisions/0027-integration-tests-sealed-network.md)):

```sh
make test-smoke-local           # the build-prepare scenario
make test-smoke-local-android   # that, then the publish-internal scenario: the unsigned Android build (about 25 minutes)
```

Both are `make test-integration` with a scenario (the next section), on the
working tree as it is: Docker is all they need. Nothing is pushed, no branch
has to exist on GitHub and no token is used. (They replaced an act run against
the pushed branch, which needed GitHub; the decision to retire it was taken
on 2026-12-03, ahead of the planned 14 days after the first green nightly.)
The Android leg is a second run because the Android build runs on amd64 on
every host and Prepare on the host's platform, and one run takes one platform.

The first Android run on a machine pulls the amd64 runner image, builds
Gradle's cache cold, and provisions the Android SDK into the harness's cache
(`scripts/self/smoke-android-sdk.sh`, in a pinned amd64 JDK container). Installing
the SDK accepts its licences, so the first run asks; answer `y`, or set
`INTEGRATION_ACCEPT_ANDROID_LICENSES=1` to agree without the prompt.

It cannot see the token a called workflow really receives, tag rules, or
macOS; for those, push a throwaway caller on a `scratch/*` branch and read the
job's "Set up job" log before merging.

### Running the integration tests

The integration scenarios run the reusable workflows from this working tree,
in containers, on a Docker network with no route out
([decision 0027](docs/decisions/0027-integration-tests-sealed-network.md)):

```sh
make test-integration                  # the default set: every scenario under test/integration/scenarios but the slow ones
make test-integration SET=slow         # the slow set: the scenarios whose expect.json says "set": "slow"
make test-integration SCENARIO=hello   # one, whatever its set
make test-integration ARGS=--record    # refresh the recorded downloads, from empty act caches
make test-integration ARGS=--record-missing  # record only what the recording lacks, from empty act caches
make test-integration ARGS=--refresh-cache  # empty the act caches of the scenarios run, then run them
```

A run replays downloads this machine recorded earlier, so it needs no network.
When one is missing (the template moved to a version this machine never
downloaded, a cache was pruned) or has expired, the run says so, fetches it and
runs the scenarios that lacked it again (`scripts/integration/run-or-record.sh`):
nothing to do by hand, and any other failure still fails. On GitHub a missing
download fails the run, since a replay there is what proves the recordings
before they are saved.

Each run ends by keeping the newest 10 runs under `.integration/`
(`INTEGRATION_KEEP_RUNS=<n>` for another number; a run another process is
still writing is never removed), since each holds hundreds of megabytes. The
caches under `~/.cache/shared-workflows-integration/` grow until pruned:

```sh
make prune-integration-caches                          # what has gone unused for 14 days, and what it freed
INTEGRATION_PRUNE_DAYS=30 make prune-integration-caches  # another age
```

It removes the act caches of scenarios that no longer exist or that no run
has used for 14 days (each run stamps `actcache/<scenario>/.used`), the proxy
entries neither served nor recorded for 14 days (the proxy stamps an entry's
modification time on every hit), the action checkouts no run's `actions.txt`
names, and the consumer pins not reused for 14 days. It leaves the mirrors,
the template and the test authority alone, and refuses while a run holds its
lock. A local run that then misses a removed entry fetches it again.

`self-integration.yml` runs both sets on `ubuntu-latest` on every push to `main`,
every night and on dispatch. On a push that is three jobs, the default set in two
halves (`INTEGRATION_PART=1/2` and `2/2`) and the slow one, about 30 minutes. While one run of `main` is going,
only the newest push after it waits, so a busy hour tests its last commit and
not each one; a merged release PR always gets a run of its own. A failed run
opens an issue, which the next green one closes (`self-failing-runs.yml`), and
`self-release.yml` tags no merged release whose code did not pass both sets
("When a release is held back", below). It
restores the recording store and the action mirrors with
`actions/cache/restore`, keyed on what changes a recording (the template's
commit and migrations, `versions.json`, app-tooling's `package.json`, the
workflows and composite actions, the scenarios, the images and
`scripts/integration/`) and then the run id, so it takes the newest store of
those inputs. Without one, or with recorded TUF metadata (sigstore's or
GitHub's) past its expiry, `scripts/integration/nightly.sh` starts from the newest
store there is and, on a push, records what that lacks while it runs
(`--record-missing`): one pass, which judges every scenario as a replay does.
The night records everything and then replays it, about 65 minutes, and a green
night on `main` saves that store with `actions/cache/save` under its own
run's key. Only a store proven by a replay is saved, so a push never fails on
a bad one. The key is the run's own because `actions/cache` never saves over a key it restored exactly, so a
fixed key would throw every re-record away and record again each night. The runner's
4 CPUs and 16 GB give one cell at a time with every act cache cold, so the job sets `INTEGRATION_RUN_LIMIT_SECONDS=0` (the 600 seconds a
laptop replay is held to) and is held to its 150-minute timeout instead. Each of
the run's settings there (`INTEGRATION_RUN_LIMIT_SECONDS`,
`INTEGRATION_SCENARIO_TIMEOUT_SECONDS`,
`INTEGRATION_SLOW_SCENARIO_TIMEOUT_SECONDS`, `INTEGRATION_STALL_SECONDS`,
`INTEGRATION_COLD_FACTOR`, `INTEGRATION_JOBS`, `INTEGRATION_MAX_LOAD`) takes the
repository variable of the same name when one is defined, so a night can be
tuned without a commit; without one it keeps the workflow's value, or
`run.sh`'s default. A
failed night uploads `.integration/`, without the run repositories, as
`integration-runs-<set>-<job>`. Its failure has an issue of its own, `Failing: Self
integration (nightly)`, since a push that passes says nothing about the recording.

Watch a run from a second terminal while it goes:

```sh
make watch-integration                 # the newest run under .integration/, redrawn each second until every scenario has a verdict
make watch-integration ARGS=--once     # one frame, then exit (exit status 0 unless a scenario failed)
make watch-integration ARGS='--run .integration/<run>'  # a given run, finished or not
```

Each scenario is one line: its **name**; its **state** (`queued` before its
`act.jsonl` has a line, `running`, then `PASS`, `FAIL`, `ERROR` for a setup
error, or `timeout`, from the `result` file its cell writes when it ends); the
**time**, elapsed while it runs and the cell's duration once it ends, with
`/limit` when the cell's `limit` file says how long it may take
(`142s/450s`); and the **detail**, the job and step it is in while running or,
for one that did not pass, the first failing job and step and the reason in
its `result`. The header counts passed, failed, running and
queued scenarios. Without a terminal it prints plain frames. For a
container-level view (the cells' networks and containers),
[lazydocker](https://github.com/jesseduffield/lazydocker) is an optional extra.

It needs Docker running and nothing else: no pushed branch, no secret, and no
network once the images are built, the actions mirrored and the fixture
consumer's template fetched.
`scripts/integration/run.sh` makes the test authority (once per user, under
`~/.cache/shared-workflows-integration/ca`, valid 30 days) and builds the runner
and act images when their tags are missing (the first run takes a minute or
two). It then works in **cells**, each an `--internal` network of its own with
its own resolver sink, package proxy, fake GitHub, LLM fake, stores sink and
OTA fake (`fake-ota.mjs`, answering as `updates.integration.test` for the app
`rnmt-integration` and the publish token `integration-ota-token`):

- the **setup cell** (sink, proxy and fake GitHub only) pins the fixture
  consumer once per run, before any scenario starts, and is removed;
- each scenario then runs in a **cell** of its own, **in parallel**, at most
  `INTEGRATION_JOBS` at a time (by default the smaller of a quarter of Docker's
  CPUs and Docker's memory over 7.5 GiB a cell, at least one. On 18 CPUs the
  whole default set took 441 s at 4 at once and 542 s at 6, where container
  creates slowed to 20-25 s and volume deletes timed out; and 4 at once in
  16 GB had the `check` cell's `pnpm install` killed by the out-of-memory
  killer, since that cell runs five jobs that each install the consumer at the
  same time, about 1.5 GiB each. So 16 GB and 18 CPUs run 2 at once.
  `INTEGRATION_JOBS` overrides it; a cell over the cap queues and says so, and its timeout counts from its
  own start. A job the kernel killed, a `Killed` line or exit 137 in act's
  log, fails its cell as `killed (out of memory?)` with the job named, in the
  watcher and the summary alike. **A run does not start on a busy host**: when
  the host's 5-minute load average is over half its CPUs, it stops with exit 2
  before the lock, naming the load and the limit. Other work on the host makes
  every container create and remove take minutes, and act fails a job whose
  container is not removed within 60 seconds, so a run started anyway fails a
  scenario twenty minutes in (a `pr-closed` replay did, at a load of 18 on 18
  CPUs). `INTEGRATION_MAX_LOAD` sets another limit, `0` none):
  its own copy of the run's repositories (`git clone --mirror`, objects
  hardlinked) with the pinned consumer, the snapshot and the action mirrors,
  seeded from the scenario's `github.json` when it has one, and its
  `caller.yml` run under act, inside the act image, on the cell's network.
  Every job container gets that network, no Docker socket, and the cell's
  resolver sink as its DNS server. The jobs of one scenario run one at a time
  (`--concurrent-jobs 1`): act 0.2.99 can crash when two of them read their
  actions at once (nektos/act#6055).
  One exception to "in parallel": act 0.2.99 names a called workflow's job
  container after the calling job's key, the workflow's name and the job's key
  alone, so two cells that reach the same job through same-named calling jobs
  (build-prepare's `prepare` from its own caller and from
  `publish-production.yml`) would share a container, and the later one would
  remove it under the earlier. Such a cell waits for the earlier one to end,
  and says so (`integration: X waits for Y, whose act job containers it
  shares`).

The package proxies share the one on-disk cache, whose writes are atomic. A
recording resolves each upstream host once per five minutes (1.1.1.1, then
8.8.8.8), and tries a lookup timeout, a refused or reset connection or a 502,
503 or 504 again three times over about seven seconds before answering 502. Each
cell's act output goes to its own `act.jsonl`, and the run prints a line as
each cell starts and ends. When every cell has ended, the run prints a table of
scenario, result and seconds, and the whole run's seconds. **A replay of the
default set must finish within 600 seconds**: a run over it fails, naming the
three slowest scenarios, each with its two longest phases (`check-security
(343s: Start the fakes 250.0s, Run act 80.1s)`). A `--record` run waits on the
real registries, so over 600 seconds it only warns (`::warning::`), naming the
same three. The limit
is the default set's alone: a run that holds any slow-set scenario, by
`SET=slow` or named on its own (`publish-internal` alone), has no whole-run
limit, and says so; each slow scenario is bounded by its own `timeoutSeconds`. **Each scenario is stopped at its set's ceiling,
450 seconds in the default set and 1200 in the slow one** (on a busy machine,
move them with `INTEGRATION_SCENARIO_TIMEOUT_SECONDS` and
`INTEGRATION_SLOW_SCENARIO_TIMEOUT_SECONDS`; the default set's may not be the
higher), or at its
`expect.json`'s `"timeoutSeconds": N` when that is lower, and fails as
`timeout`. A slow-set scenario that sets `timeoutSeconds` is stopped there
instead, higher or lower than 1200: `publish-internal`'s Android build runs
past 1200 seconds even with a warm cache, so it sets 3000. **A scenario
that is stuck is caught long before its limit:** once act has written nothing
to its log for `INTEGRATION_STALL_SECONDS`, 600 by default (the longest
silence seen across 89 runs was 175 seconds, while a job set up its
containers, 177 in `publish-internal`'s warm Android build, and real Android
builds on GitHub go quiet for at most 84),
its container is stopped and it fails as `timeout`, the reason naming the
stall and the job and step it was last in; a scenario's own
`"stallSeconds": N` replaces that limit for it alone. **A job stuck in a loop
that keeps printing is caught by its own limit:** `"jobTimeoutSeconds":
{"<job>": N, "*": M}` gives each job, by its jobID or trimmed act path as
`jobs` names it, the most seconds it may run, `"*"` every job it does not
name, and a job past its limit stops the scenario as `timeout`, naming the
job (`scripts/integration/job-overrun.mjs` reads act's log every few
seconds). With a cold act cache each job's limit is multiplied by
`INTEGRATION_COLD_FACTOR`, 3 by default, since a first build takes about
three times as long (`publish-internal`: 2656 seconds cold, 911 warm, its
Android build 815 of them, so its limits are 1800 for that job and 300 for
each other); the nightly run keeps no act cache, so there every job is held
to its cold limit; the line that says a cell started names its limit. These ceilings
are for a warm act cache (below), one a run of the scenario filled to its end:
a cell whose act ended before its limit writes `.filled` into it. A cold one,
on the first run or after `--refresh-cache` or `--record`, gets the slow
set's 1200 seconds, since a job stopped at its limit never reaches the post
steps that save the cache. A run stopped at its limit leaves an earlier
`.filled` in place, so a scenario too slow on a warm cache stays held to 450. Judge the times
on a warm replay.

**Each scenario keeps an act cache of its own** across runs, in
`~/.cache/shared-workflows-integration/actcache/<scenario>/`, mounted into
its cell's act container and given to act as `--cache-server-path`. It is
what `actions/cache`, mise-action's and setup-node's caches talk to, so the
second run finds the pnpm store, mise's tools and Gradle's caches warm, as
CI's GitHub Actions cache is, and the first run on a machine, or after
`--refresh-cache`, is cold. It is one per scenario, never shared, because act
0.2.99's cache server keeps its index in one bbolt database (`bolt.db`) that
one process at a time holds locked; every checkout on the machine reaches the
same caches, so the run lock is the machine's (below). A run's cleanup leaves the caches;
`ARGS=--refresh-cache` empties those of the scenarios it runs, and
`ARGS=--record` does the same, so what it records is everything a cold run
asks for. The slow set is `publish-internal`: it calls `build-android.yml`
itself and asserts its artifacts, so there is no scenario of its own for it.
`test-e2e.yml` has none, because it needs an emulator or a simulator:
`self-smoke.yml` runs it weekly on GitHub's own machines.

What act runs is this working tree as it is on disk, uncommitted and
untracked files included, ignored ones left out:
`scripts/integration/snapshot.sh` commits it, through a temporary index and
object directory so the checkout's own index, refs, stash and files are never
touched, into
`.integration/<run>/repos/blinkbitcoin/shared-workflows.git`, and each
scenario runs in a clone of that commit whose origin is
`https://github.com/blinkbitcoin/shared-workflows`, so act hands its jobs that
repository and that commit as `github.repository` and `github.sha`. The
caller is copied into the clone, never into the snapshot.
`scripts/integration/mirror-actions.sh` mirrors every action that commit's
workflows and each scenario's caller use, and every action those actions use,
into `~/.cache/shared-workflows-integration/mirror/`: a shallow fetch over
plain https, the first time a ref is seen, and nothing after (about 40 MB for
the 25 refs today). A sha pin must resolve to exactly that commit, and is never
fetched again. A tag or branch (`actions/checkout@v7`) is frozen at the commit
it was last fetched at: only `ARGS=--record` asks GitHub again and moves it.
Each run lists every ref and its commit in `.integration/<run>/actions.txt`
and in its log, and gets a bare copy of each mirror beside the snapshot.
The mirror cache is shared by every checkout and worktree on the machine, so
each repository's mirror is read, fetched into and copied only under its lock
(`<repository>.git.lock`, holding its pid): a second run says it is waiting
and then finds the ref the first fetched. The fixture consumer's template
mirror (`~/.cache/shared-workflows-integration/consumer/`) is created and
fetched into under the same kind of lock. A lock whose pid is gone is
cleared; one still held, or still being cleared, after
`WORKFLOWS_INTEGRATION_MIRROR_LOCK_WAIT` seconds (600) fails, naming it and
its fix. A new mirror is made under a temporary name and renamed whole.

All three locks - these two and the run lock below - are one helper,
`scripts/lib/lock.sh` (`lock_acquire LOCK WAIT_SECONDS LABEL`, `lock_release`,
`lock_release_all` from the caller's `EXIT` trap): the lock is a file whose
pid is written first and hard-linked into place, so it never exists empty,
and a stale one is cleared only by the process that makes
`<lock>.takeover-<dead pid>`, and only while the lock still holds that pid.
The run lock waits 0 seconds (a second run is refused at once); the mirror
locks wait.

The **fake GitHub** (`scripts/integration/fake-github.mjs`) joins the network as
`github.com`, `codeload.github.com`, `api.github.com` and `uploads.github.com`,
and serves those repositories: git over smart HTTP through `git http-backend`
(protocol v2, and pushes, each recorded in its state, which `GET /__state`
returns), `codeload.github.com/<owner>/<repository>/tar.gz/<ref>` as
`git archive` under the directory codeload names (`<repository>-<tag without
its v>/`, `<repository>-<branch>/` or `<repository>-<sha>/`), a `HEAD` of it
answered with the headers alone and no archive built (pnpm 12 waits on that
`HEAD` for only five to ten seconds, whatever its fetch timeout, and past them
resolves the package through git instead, which the pin step refuses), and the two API routes
`actions/checkout` asks before it clones: the repository, with its default
branch from the bare repository's `HEAD`, and its hash algorithm. A release
download (`github.com/<owner>/<repository>/releases/download/<tag>/<name>`) of
a published release in its own state, the `browser_download_url` its API gives
for an asset a job uploaded, is served from that state (a `404` when the
release has no such asset); any other is forwarded to the package proxy, which
records and replays it like any download; the proxy answers `github.com` for
those paths alone. As on GitHub, an owner and a repository name are taken in
any case on every host (git, codeload, release downloads, the REST paths,
uploads and GraphQL's variables): `Blinkbitcoin/Shared-Workflows` reaches the
same bare repository and the same state, and every answer names the
repository as it was created. Its releases keep GitHub's rules: a draft has no
tag, and is not found by tag, until it is published, its `html_url` and
`browser_download_url` naming an `untagged-<20 hexadecimal digits>` form in
place of the tag (a download of that form is a `404`); only a published
release holds its tag, so two drafts may name one tag, and of the two the
first published takes it and publishing the second is GitHub's `422
already_exists`; an edit that publishes a release or moves it to another tag
makes that tag, and refuses one another published release holds;
`target_commitish` is a branch or a full commit sha; and a release or asset id
is never given twice. A workflow dispatch takes only the inputs the workflow
file's `workflow_dispatch` declares at the dispatched ref, and every required
one without a default (GitHub's `422`s, `Unexpected inputs provided` and
`Required input '<name>' not provided`). As on GitHub, reading needs no credentials
(every repository it serves is public) and writing does: a push, or a `POST`,
`PATCH`, `PUT` or `DELETE` to an API route (GraphQL included), without an
`Authorization` header holding a token is a `401`, logged as `denied`, which
fails the scenario. A push's first request, its anonymous
`info/refs?service=git-receive-pack`, gets the `WWW-Authenticate: Basic`
challenge instead, logged as `challenged`, which fails nothing: git with
credentials in the URL or a helper asks that way first and then again with
them, and git with none fails the push on its own. So a step that forgets
`GH_TOKEN`, or pushes through a checkout with `persist-credentials: false`,
fails here as it would there. A write also needs its job's permissions, as on
GitHub: act gives every job one `GITHUB_TOKEN`, `integration-fake-token`, so
the fake tells the jobs apart by the container a request comes from (run.sh
records each container's address, and act names a job's container after the
job), and judges the write by that job's permissions, which run.sh has
`scripts/integration/permissions.mjs` work out from the caller and the
workflows it calls before act starts. A write the job may not make - a
release from a job granted `contents: read`, a push that changes a file under
`.github/workflows/`, which no `GITHUB_TOKEN` may - is GitHub's `403 Resource
not accessible by integration`, logged as `forbidden` with the job, which
fails the scenario unless its `expect.json` counts it (`"requests":
{"forbidden": 1}`, as `build-prepare-read-only` does). A called job asking
for more than its caller grants fails the scenario before act runs, as GitHub
refuses to start such a run. The App token `create-github-app-token` mints
has the App's permissions: a scenario's `github.json` may narrow them
(`"app": {"permissions": {"contents": "read"}}`; every one by default), and
the action's `permission-*` inputs narrow its token further, as on GitHub
(docs/decisions/0027-integration-tests-sealed-network.md). Anything else, on any of its
hosts, is a `501` logged as `undeclared`, and fails the scenario, naming it:

```text
FAIL release 1s: requests.undeclared: expected 0, got 1: POST api.github.com /graphql (act exited 1, its log: ...)
```

act gives every job one token that can do anything, so what GitHub would let
each job's token do comes from the **permissions resolver**,
`scripts/integration/permissions.mjs`. Given the caller (`--caller FILE`), the
checkout each `OWNER/NAME/.github/workflows/X.yml@REF` call reads
(`--repository OWNER/NAME=DIR`, whatever the ref; a `./` call reads the
repository its own file is in) and the repository default (`--default read`, a
new repository's, or `write`), it prints every scope of every job as JSON,
keyed by the name act logs the job under: `<caller's name or file name>/<job>`
for the caller's own jobs, `<nearest calling job>/<called workflow's
name>/<job>` for a called one, each job its `name:` (expressions evaluated) or
key. It applies GitHub's rules: a job's block replaces the workflow's, a scope
a block leaves out is `none`, a called workflow starts from its calling job's
permissions and can only keep or lower them, at every level of nesting, and a
request above that is an `::error::` naming the job and scope (exit 1), as
GitHub refuses to start such a run.

A scenario's `github.json` seeds its cell's fake GitHub: `releases`, `runs`,
`dispatches`, `pulls`, `pushes` and `sarifs` start its state, and `refs`,
`{"<owner>/<repository>": {"tags/v1.2.3": "<sha, ref or HEAD>"}}`, are written
into the cell's copies of those repositories (`check-ref-format`, then
`update-ref`) before the fake says it is ready.

Once it runs, `scripts/integration/consumer.sh` derives the **fixture
consumer**, the template at `test/integration/consumer.json`'s commit (kept in
`~/.cache/shared-workflows-integration/consumer/`) with
`@blinkbitcoin/app-tooling` pinned to the snapshot by the package's own
`fix-tooling-pin`, run in the runner image so its lockfile refresh goes
through the package proxy and fetches the snapshot's tarball from the fake
GitHub. The fake GitHub serves it as
`blinkbitcoin/react-native-mobile-template`, and act gives the jobs its commit
as `vars.INTEGRATION_CONSUMER_SHA`: `hello` checks it out with
`actions/checkout` at the commit the workflows pin and proves both pins. A pin
that fails is a setup error naming any request nothing served; one that went
on past such a request (pnpm's supply-chain check does not ask for the same
attestations on every run) is a warning naming it. consumer.sh tells docker
failing from the pin failing: docker exiting 125 (Docker not running, the image
or the network missing) or 126 and 127 (the image cannot run the command) exits
2 naming Docker or the image and its fix, never the lockfile.

A scenario that needs the consumer to carry files the template leaves to an
app, such as the store listing copy whose placeholder the release lanes stop
on, puts them under its own `consumer-files/`: the cell commits them over the
consumer's main in its own copy of the repositories, with a fixed identity and
date, before its fake GitHub starts, so a seeded `HEAD` names that commit, and
act gives the jobs that commit as `vars.INTEGRATION_CONSUMER_SHA`. Every other
cell keeps the pinned consumer as it is. publish-store-listing and
publish-production do this.

A host no fake stands in for resolves to the **resolver sink**
(`scripts/integration/resolver-sink.mjs`), which logs it and closes the
connection at once, so a job reaching for it fails in milliseconds instead of
hanging. Every name a job resolves that no fake answers as is logged at its
lookup, so reaching an unexpected host on any port fails the scenario, and a
connection to the sink on TCP 80 or 443 is logged again with its `Host` or
TLS server name. Any sink line fails the scenario, naming the host (`(no host)` when
the line names none):

```text
FAIL leak 1s: requests.sink: expected 0, got 1: DNS registry.example.org A (act exited 1, its log: ...)
```

A scenario that reaches a host on purpose lists it in its `sink-allowed`, one
per line: `hello` does, for the probe that proves the seal from inside its
job.

Not logged: a connection to a literal address, a host in `sink-allowed` or a
host a fake answers as reached on a port nothing serves there, and UDP other
than DNS. The internal network refuses each at once, and a job that tolerated
the refusal would also have had to reach its host without a lookup the sink
logs ([ADR 0027](docs/decisions/0027-integration-tests-sealed-network.md)).

The package registries and release downloads (`registry.npmjs.org`,
`rubygems.org`, the Maven and Gradle hosts, `nodejs.org`, `pypi.org`,
`tuf-repo-cdn.sigstore.dev` (the sigstore trusted root mise-action refreshes
before it verifies mise's bundle), `tuf-repo.github.com` (GitHub's trusted
root, which mise loads to check a tool's GitHub artifact attestation) and the
rest of the list in
`scripts/integration/run.sh`) are answered by the **package proxy**
(`scripts/integration/package-proxy.mjs`), which joins the network under each
of their names. A run replays: the proxy answers from
`~/.cache/shared-workflows-integration/proxy/`, the status, headers and body
byte for byte, keyed on the method, the host, the path with its query string
and the request's `Accept` (lower case, without the spaces around `,` and
`;`), since npm serves one URL as an abbreviated or a full document by
`Accept`. pnpm asks one package abbreviated in one run and in full in another,
by what its restored metadata cache holds, so a replayed abbreviated
`registry.npmjs.org` request with no entry of its own is answered from the
full document of the same URL, a superset of it (never the other way round),
and so is a `*/*` request, which the registry answers with that document. Each
`recorded`, `recorded-earlier`, `revalidated` and `missed` line of `requests.jsonl` carries
the `accept` and the `key` it was keyed on, so a miss can be set beside its
recording. Nothing in the run has a route out. `ARGS=--record` gives the proxy
alone a second, ordinary network for the run, through which it asks the real
hosts and stores every 2xx and 3xx answer, a 404 and a 410 (Gradle and Maven
probe for files that are not there), following redirects to hosts on its list
and sending the client's `Authorization` and `Cookie` on only while the host
stays the same. Any other 4xx (a 401, 403, 408 or 429) says something about
the credentials or the moment, not the URL: it is passed through, logged
`upstream-error` and never stored, so it fails the recording rather than every
replay after it. A recording killed mid-write leaves a `*.tmp` beside its
entry; the next proxy to start removes those over ten minutes old. A request
it has not recorded, or one for a host off its list, fails the scenario,
naming it:

```text
FAIL npm 1s: requests.missed: expected 0, got 1: GET registry.npmjs.org /is-number (run make test-integration ARGS=--record-missing) (act exited 1, its log: ...)
```

On your machine that line is followed by a second run, which records the
request and judges the scenario again; on GitHub it is the verdict.

Recording asks the registries for every body unencoded, so the cache holds
it as any client can read it. Each cell's proxy asks upstream once per entry:
a request for an entry it is recording waits for that recording, and a later
one is answered from it and logged `recorded-earlier`. Every job of a cell
asks for the same ~2,700 full npm documents, over a gigabyte unencoded, and
asked once per job they filled the line until pnpm gave up on 30 MB tarballs
after its 60-second request timeout (`error decoding response body`). Each
scenario's cell has a proxy of its own, and a recording's proxies share one
directory of marks, `.checked/<run id>` in the store: an entry any of them
fetched upstream, recorded or revalidated, is marked there, and every other
proxy of the run answers it from the store (`recorded-earlier`), so a run asks
upstream once per entry, not once per scenario. The run removes its marks
when it ends. A recording also fetches over this machine's own connection,
where a whole request outlasts the timeouts the clients keep for a GitHub
runner (mise gives a download 30 seconds, pnpm a request 60), so its jobs and
its pin step get 30 minutes instead (`MISE_HTTP_TIMEOUT`,
`PNPM_CONFIG_FETCH_TIMEOUT` and `NPM_CONFIG_FETCH_TIMEOUT`, bounded by each
scenario's own limit); a replay, served from disk, keeps the clients' own.

`ARGS=--record-missing` records only what the store lacks, for when a
dependency moved (a local run that misses one starts it by itself): like `--record` it starts from empty act caches and pins the
consumer again, so every request a cold run makes is asked, but an entry the
store holds is answered from it (`replayed`) and only a missing one goes
upstream, except a listing. A listing changes upstream while its request stays
the same, so it is asked for again: an npm package document, Bundler's compact
index (`index.rubygems.org/info/<gem>`, `/versions`), PyPI's simple index, a
Maven repository's `maven-metadata.xml`, Gradle's and Node.js's version lists,
mise's release listings (`mise.jdx.dev`, `mise-versions.jdx.dev`,
`mise-java.jdx.dev`), sigstore's and GitHub's TUF metadata, whose timestamps
expire within days, and what the Semgrep, Expo, React Native Directory and osv.dev APIs
answer. `LISTINGS` in `scripts/integration/package-proxy.mjs` says, host by
host, which paths are listings. What never changes once published (a tarball,
a gem, a wheel, an artifact or download of one version, a release asset) is
replayed, and a request with a body is keyed on that body, so a dependency that
moved asks with another one, which is missing and recorded. A test fails when a
host on the allow list is in neither `LISTINGS` nor `UNCHANGING_HOSTS`. A
listing is asked again with the stored answer's `ETag` and `Last-Modified`; an
unchanged one costs a 304 and is answered from the store (`revalidated`), and a
changed one, or one stored without either, is recorded over it. A
full `--record` downloads about 1.1 GB, all but about 130 MB of it npm package
documents (pnpm's `minimumReleaseAge` and `trustPolicy` read every version's
publish time and provenance, which only the full document has), and on a
connection of a few megabytes a second the largest of them, 28 MB, does not
arrive inside pnpm's 60 seconds. `--record-missing` downloads the listings
that changed and the packages that are new. It keeps the mirrored actions'
tags where they are, and what it holds is refreshed only by a full `--record`,
which the nightly job runs whenever its inputs change.

**The verdict is `scripts/integration/assert-run.mjs`'s and act's exit
status together.** Once act ends, the run writes the cell's `github-state.json` (the
fake GitHub's `GET /__state?repository=<consumer repository>`, read from
inside the cell) and its `ota-state.json` (the OTA fake's `GET /__state`: each
platform's updates with their branch, runtime version and status, and every
manifest asked for with what was served), and checks the scenario's directory
against its `expect.json`: the jobs' results (a job named by its id, or by
the path act gives a job of a called workflow, `CALLING-JOB/WORKFLOW/JOB`,
where WORKFLOW is the called workflow's `name:`, or its file name when it has
none: `Upload Android/Publish store/Store`; a key one segment of which names
no job or called workflow the caller reaches fails, so a misspelled `skipped`
cannot pass on a missing line), the error lines a job must have
written (`"errors": {"<job>": ["text", ...]}`, each text found in one of the
job's `::error::` lines, which act records in act.jsonl as `command: "error"`
entries), the artifacts, the GitHub state,
the OTA state (`"ota": {"ios": [...], "android": [...], "manifests": [...]}`,
each entry matched by the fields it gives) and the
request counts, where the sink (beyond `sink-allowed`), the stores sink, and
the proxy's and the fake GitHub's `missed`, `denied`, `forbidden`,
`undeclared`, `error` and `upstream-error` lines all default to 0. An answer upstream cut short
partway through its body (an `upstream-error` with a status below 500 and a
`reason`) is not counted when a later line for the same method, host and path
in that cell was answered (`recorded`, `recorded-earlier`, `revalidated`,
`replayed` or `served`): the client retried and got it. A cut with no such retry, a 5xx and
an unreachable upstream still count. A scenario passes when every expectation holds and act exits 0.
act exiting non-zero passes only when a job `expect.json` names failed, as it
expects: a scenario that expects a job to fail passes when it fails. A failed
job `expect.json` does not name fails the scenario, naming it (`jobs
expect.json does not name failed: caller/Check security/Code`), even when every
job it names held, as `check-security`'s verdict job does beside a crashed
scanner; so does act failing with no job it names failed. The result line
names act's exit status beside any failure.

Each run writes `.integration/<UTC run id>/` (gitignored):
`fakes/<name>.jsonl` with every request the setup cell's fakes saw, and per
scenario its cell's `fakes/`, `repos/`, `cell.log` (everything the cell
printed, with a `trace:` line for each phase: copying the repositories, seeding
the action cache, working out the permissions, starting the fakes, resolving
the actions, running act and reading the verdict), `act.jsonl` (act's `--json` log), `artifacts/`, `github-state.json`,
`ota-state.json`, `verdict.json` (assert-run's) and `requests.jsonl`, its own
cell's fakes' lines (the proxy's carry an `outcome`: `recorded`,
`recorded-earlier`, `revalidated`, `replayed`, `denied`, `missed` or `upstream-error`; the
fake GitHub's `served`, `not-found`, `forwarded`, `undeclared` or `error`),
and `consumer-requests.jsonl`, the lines from the fixture consumer's pin. The
script exits 0 when every scenario passed, 1 when one failed (or the default
set went over 600 seconds) and 2 on a usage or setup error (an unknown
scenario, a scenario name that is not lower-case letters, digits and dashes,
an unknown `SET`, a missing command, Docker not running, a fake that did not
start, an `expect.json` assert-run cannot read). A caller, or a workflow it
calls locally, with a job that declares `services:` is such an error: act runs
that job on a network of its own, with a route out, so it cannot be sealed. So
is a reusable workflow called in the remote form
(`OWNER/REPOSITORY/.github/workflows/X.yml@REF`), which act would fetch and
run without that check: a scenario calls the snapshot's own,
`./.github/workflows/X.yml`.

One run on the machine at a time, from whichever checkout or worktree: a
second is refused at once while the first is alive, naming the first's
checkout and pid (`run.lock` and `run.holder` under
`~/.cache/shared-workflows-integration/`), and saying to wait for it. Every
run shares what lives there and in Docker by fixed names: each scenario's act
cache, the containers of called workflows' jobs (act names them after the
calling job, never the caller's file), the test authority's directory and the
`act-toolcache` volume, so two runs at once would remove each other's under
them. A run killed outright leaves its lock (`scripts/lib/lock.sh`'s, taken
without waiting); the next run takes it over, naming the killed run's pid and
checkout, and removes the networks killed runs left, from any checkout, with
their containers.
Two runs that start together after such a
crash cannot both clear it: only the one that makes
`<lock>.takeover-<dead pid>` (beside the lock)
removes the lock, and only while it
still names that pid, so the other stops as already running. A run killed
in that instant leaves the takeover file, and the next run says to
remove it. Each cell removes its own containers and network as it ends, so a
cell waiting for a free slot finds its memory free, and the run removes any a
cell left when it ends, passes, fails or is stopped with Ctrl-C or SIGTERM, and
then every container still named `integration-<run>-` and every network of
the run, so a `docker run` the signal cut short leaves nothing. Every network
ends in a number derived from the checkout's path (a cell's is
`integration-<run>-<scenario>-<number>`), so a run clears only its own
checkout's leftovers, and each scenario's caller runs under a file name of its
own, since act names the caller's own job containers after the workflow (so a
caller has no top-level `name:`; the script refuses one). The `act-toolcache`
volume's name act 0.2.99 fixes: each run removes it before it starts and after
it ends, so a job starts with that tool cache empty or holding what a job of
the same run put there, never anything older. It is not
kept per scenario like the act cache: act fixes its name and mounts it at
`/opt/hostedtoolcache` itself, so a second mount there collides with act's,
and CI keeps nothing in the tool cache between jobs either; what CI carries
over is the `actions/cache` content the act cache holds.

## What a change usually needs

- **A script change** needs a case in the script's own test file
  (`test/<name>.bats`, or `test/<name>.test.mjs` for a Node script), with
  every assertion ending in `|| fail "..."` (see the header of
  `test/assertions-enforced.bats` for why).
- **A workflow interface change** — an input, output, secret or env var — needs
  the matching row in [`docs/consumer-guide.md`](docs/consumer-guide.md), and
  the fixtures under `test/fixtures/consumer-min/` updated in the same commit.
  `test/consumer-contract.bats` keeps the guide's examples and the fixtures
  byte-identical.
- **A new gate** - a step in `check.yml` or `test-unit.yml` that runs a consumer
  script - needs its requirement in `contract.json`, gated on the step's input;
  `test/consumer-contract.bats` fails until it has one. From the pin bump that
  takes it to that release, a consumer's `Contract` job then requires `make ci` to reach it, and fails
  a consumer whose `make ci` runs a gate no CI step does. It used to be a
  comment, and four gates ran locally and in no CI job at all.
- **A change to a script the consumer also ships** — today
  `scripts/release/resolve-version.sh` and `scripts/release/build-info.sh` —
  has to move both copies. They are contract-identical, not byte-identical. The
  consumer's own tests compare its copy with this one through `$WORKFLOWS_DIR`,
  so a change here that the consumer's copy does not follow turns the
  consumer's CI red on the pin bump that takes it to that release.
- **A tool version bump** is edited in `packages/app-tooling/versions.json`
  alone; `node scripts/self/render-versions.mjs --write` then generates
  `scripts/lib/versions.sh` (and its package copy) and the `[tools]` block of
  `.mise.toml` from it. Only the workflow input defaults that mirror a pin are
  moved by hand, in the same change; `make check-version-pins` fails on a
  generated file that has drifted and on a default that disagrees.
- **A change to a workflow's `permissions:`** - a block added, removed or
  raised in a reusable workflow, or a new job with one - needs
  `node scripts/self/render-caller-permissions.mjs --write` in the same change.
  It regenerates `packages/app-tooling/caller-permissions.json`, the table the
  package ships so an app's `Contract` job can fail a calling job that grants
  less than the workflow needs. A job with no block at either level inherits
  its caller's token and cannot be read from the YAML: what it needs, always
  and per input, is written by hand in `INHERITED` in that script, each with
  the step that needs it, and the render fails naming any such job it does not
  list. `test/render-caller-permissions.test.mjs` fails (`make test-scripts`)
  while the committed table is stale.
- **A change to a preset** (`packages/app-tooling/src/presets/` and `src/expo/`) keeps its test green: the test
  evaluates the template's file as it was and the file it becomes
  (`packages/app-tooling/test/fixtures/template/<tool>/`), and the change has to
  keep producing the template's configuration, or say in the PR what the
  template has to change with it. The consumer guide shows each `future.*`
  file, and `package.test.mts` fails until both move together.
- **A new `##`-documented make target** needs a row in the `AGENTS.md` command
  table, and vice versa — `test/docs-contract.bats` checks both directions.

## Pull requests

Fill in the template checklist honestly. Keep PRs reviewable; split mechanical
churn into its own commit. If a change is breaking for an app on its next pin bump,
say so in the PR body — that bump's pull request is the only thing standing
between a mistake here and every consumer's CI.

Releases are automated: release-please keeps a release PR open on `main`, and
squash-merging it cuts that component's version; the workflows' release also
re-points the moving `v0`/`v0.<minor>` tags. Never move a tag or edit a version
by hand. There is one release PR per component (the workflows,
`@blinkbitcoin/app-tooling`, `@blinkbitcoin/story-contract` and
`@blinkbitcoin/shard-runner`), and every push to `main` rebuilds each open one
on that `main` (`always-update` in `release-please-config.json`), so the others
stop conflicting once a merged one is out. Each rebuild dismisses an approval: approve
a release PR right before merging it. When a package releases, its publish job
in `self-publish.yml` runs the package's tests first: `Publish app-tooling` runs
`make test-app-tooling` and `make test-fastlane`, `Publish story-contract` runs
`make test-story-contract`, and `Publish shard-runner` runs `make test-shard-runner`.
The release PR's CI is the gate, and this is the one that still holds when a
merge skipped it.

The job then packs the package once (`scripts/self/pack-app-tooling.sh`),
attests that tarball with `actions/attest-build-provenance`, and publishes the
same tarball to GitHub Packages, so what installs is byte for byte what was
attested. `npm publish --provenance` would be simpler, but it signs only for
registry.npmjs.org. How a consumer verifies app-tooling is in its README
([Verifying a release](packages/app-tooling/README.md#verifying-a-release)).

#### When a release is held back

Merge a release PR whenever its status `Release / Tested on main` suits you:

| Status | The integration scenarios on `main` | Merging the release PR |
|---|---|---|
| Success | passed | releases at once |
| Pending | are still running | releases by itself when they pass |
| Failure | failed | releases nothing: fix `main` first |

The first job of `self-release.yml` decides it (`scripts/self/release-tested.sh`)
and makes the tag, on the commit it judged. release-please changes only version
numbers and changelogs, so a release counts as tested when the commit under it
passed; a release PR with any other change in it has to pass on its own. Each
merged release goes on its own, but the open release PRs are not rebuilt while
one waits, so a second one may show a conflict until the first is out.

While a release waits, the branch `release-waiting/<tag>` holds its commit.
Leave it: GitHub refuses the workflow a tag on a commit whose workflow files are
on no branch, and `self-publish.yml` deletes it at the end.

A release merged while `main` was broken stays held, since its code is broken,
and it needs a person:

- **The cause was outside this repository** (a registry was down): run the
  failed jobs of that commit's `Self integration` run again. The release goes
  out when they pass; if it does not, start `Self release` by hand
  (`gh workflow run self-release.yml`).
- **The commit has no `Self integration` run:** start one on the branch that
  holds it (`gh workflow run self-integration.yml --ref release-waiting/<tag>`)
  and, once it passed, `Self release`.
- **The code was at fault:** drop that version. Revert the release PR's commit
  in a pull request. Once that is merged, take the label `autorelease: pending`
  off the old release PR, delete `release-waiting/<tag>`, and start
  `Self release` by hand. release-please then opens a new release PR for the
  same version, with the fix in it.
