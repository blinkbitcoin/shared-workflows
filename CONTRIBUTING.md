# Contributing

Start with [`AGENTS.md`](AGENTS.md) — it has the folder map, the full command
table and the rules CI enforces. This file covers the workflow around a change.

## Setup

```sh
mise trust && mise install   # node, pnpm, ruby, shellcheck, actionlint, zizmor, gitleaks, bats, yq, jq, typos, lefthook, act, semgrep, typescript
make setup-hooks                   # install the git hooks (once per clone, see below)
make check                   # verify the toolchain by running every gate
```

`make setup-hooks` installs into `.git/hooks`, which a `git worktree` **shares with
the main checkout**. So it is one command per clone rather than per worktree,
and running it from a topic worktree makes these hooks live in every worktree
of that clone — including the main one. `mise exec -- lefthook uninstall`
reverses it.

There is no `package.json` and nothing to `npm install`: every tool comes from
`.mise.toml`, and the hooks call them through `mise exec --` so a hook and CI
run the same pinned binary. The one exception is commitlint, which npx fetches
on demand with the same invocation `scripts/checks/commits.sh` uses in CI.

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

Scopes: `actions app-tooling checks ci dependencies docs e2e lib native ota release self test
tooling web workflows` (`commitlint.config.mjs` is the source of truth).

Pull requests are **squash-merged**, so GitHub uses the **PR title** as the
commit message on `main` — and release-please reads those messages to decide
the next version and write the changelog that consumers read before moving
their pin. Mark breaking changes with `!` (`feat(workflows)!: ...`) or a
`BREAKING CHANGE:` footer, and say in the PR body what a consumer has to change.

## Before you push

```sh
make check   # check-ci (shellcheck, actionlint, zizmor), test (bats, the packages, the Node scripts, the Ruby lanes), check-coverage-scripts (bashcov), check-version-pins, check-tool-versions, check-spell (typos), check-secrets (gitleaks)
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
`test-package.xml` and `test-scripts.xml`, JUnit with each test's time; and the
report's own `timing.json`, every suite included. `.timing/latest` points at the
last run reported. A gate that fails stops make before its report, and that is
when you want it: `make report-timing` prints the newest run, and
`node scripts/self/timing-report.mjs .timing/<run>` any other. In CI every
self-ci job that runs make writes the same report into its job summary and
uploads its `.timing/` as the `timing-<job>` artifact, kept 14 days; the bats
suite runs as three jobs side by side (`scripts/self/test-group.sh` puts each
file in the group of the script it tests), each uploading
`timing-tests-<group>`, and `TEST_UNIT_GROUP=<group> make test-unit` runs one
group locally. `make check-coverage-scripts` runs the suite again under bashcov and
shows as a target of its own, about as long as `test-unit` (below, "Line coverage
of the bash scripts"). The report
is advice, never a gate: it cannot fail `make check`, the pre-push hook or a CI
job.

### Line coverage of the bash scripts

`make check-coverage-scripts` runs the bats suite a second time under
[bashcov](https://github.com/infertux/bashcov) and reports the line coverage
of every bash script under `scripts/`: one row per script, lowest first, with
the lines no test ran, and the total, in `.coverage/scripts/report.txt`
(gitignored; CI's `Unit / Bash coverage` job uploads it as `coverage-scripts`).
A script no test runs at all is in the table at 0%, so it lowers the total. The
gate fails when the total is below `COVERAGE_TOTAL_FLOOR` or one script is below
`COVERAGE_FILE_FLOOR` (both in the Makefile). The floors are only ever raised:
the total floor is the coverage measured when the gate came in, rounded down,
and a change that adds untested lines has to test them rather than lower it.

bashcov turns on bash's xtrace with a file descriptor of its own
(`BASH_XTRACEFD`), so it follows every bash process a test starts, `run bash`,
subshells and copies included. Two things follow from how it does that:

- It needs bash 4.1 or later. macOS's `/bin/bash` is 3.2, so the script puts
  the first newer bash on `PATH` first (on a Mac, `brew install bash`), and
  tracing is switched on only in a bash that new (`test/coverage/xtrace.bash`):
  the fakes tests write start with `#!/bin/bash`, and a traced 3.2 would write
  its trace into the test's stderr.
- One bashcov runs per bats file, one per core and the largest file first, each
  with its own pipe, rather than one around `bats --jobs`, which stalled. A copy of a script a test runs (the
  app-tooling package's byte-identical copy, or one under the test's temporary
  directory) counts toward the original (`test/coverage/bashcov-run.rb`).

It costs about as long again as `make test-unit` (it is the same suite, traced),
and the timing report shows it as its own target. Each bats file's output under
coverage is in `.coverage/scripts/logs/`; a file that fails only under coverage
is named in a warning, and its lines count as not run.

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
| `scripts/ota/export.sh` | `test/ota-export.bats` (`scripts/web/export.sh` already has `test/export.bats`) |
| `packages/app-tooling/lib/env-validate.mjs` | `packages/app-tooling/env-validate.test.mjs` (`make test-package`, 100% gate) |
| `packages/app-tooling/bin/check-tool-versions.mjs` | `packages/app-tooling/check-tool-versions.test.mjs` |
| `packages/app-tooling/lib/pin.mjs` | `packages/app-tooling/pin.test.mjs` |
| `packages/app-tooling/presets/oxlint.mjs` (an Expo preset) | `packages/app-tooling/oxlint.test.mjs` |
| `packages/app-tooling/expo/jest/mocks/expo-updates.cjs` | `packages/app-tooling/expo-updates.test.mjs` |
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

`make test-package` holds every Node package under `packages/` at 100% lines,
branches and functions. Each program's command-line entry is a `main(argv, { ... })` that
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
<sub><!--count:scripts-->160<!--/count-->+ scripts · <!--count:tests-->2400<!--/count-->+ tests</sub>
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
  `packages/app-tooling/bin/check-contract.mjs`. That covers package scripts,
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
Linux half of a consumer's internal release here with [nektos/act]:

```sh
make test-smoke-local           # Prepare, against the template at main
make test-smoke-local-android   # Prepare, then the unsigned Android build (about 25 minutes; see below)
```

A warm Prepare takes about a minute and a quarter (73 seconds on an arm64
Mac, 42 of them `pnpm install` linking from the warm store); the first run on
a machine fills act's cache and takes about three minutes. The caches are the
ones the workflows already use (mise's tools, the gems, the pnpm store,
Gradle), kept by act's cache server in `~/.cache/actcache` between runs. Each
run still starts in a fresh container, so what runs is what a consumer's
runner runs, with warm caches.

The Android leg is its own target, for a change that reaches
`build-android.yml` or the scripts it runs: about 25 minutes warm, 21 of them
the Android job, and its release Gradle build about 18 and a half. GitHub's
own runner does the same job in about 16 minutes (12 and a half of Gradle), so
this is about 1.3 times CI, the price of emulation: the leg runs on amd64 on
every host, emulated on an arm64 Mac, because Google publishes the Linux
build-tools and NDK for x86_64 only. The first `--android` run on a machine
takes about 35 minutes: it pulls the amd64 runner image, builds Gradle's cache
cold, and provisions the SDK.

act's runner image has no Android SDK (GitHub's `ubuntu-latest` ships one), so
the script keeps one in the Docker volume `smoke-local-android-sdk`, mounts it
into every job at `ANDROID_HOME`, and fills it once
(`scripts/self/smoke-android-sdk.sh`, in a pinned amd64 JDK container): the
pinned command-line tools, checked against their SHA-1, and the packages the
Android Gradle Plugin falls back to. Installing them accepts their licences, so
the first `--android` run asks first; answer `y`, or set
`WORKFLOWS_SMOKE_ACCEPT_ANDROID_LICENSES=1` to agree without the prompt. The
build fetches the rest of what the app asks for into the same volume.
`docker volume rm smoke-local-android-sdk` starts it over.

It needs Docker running and the current branch **pushed**: build-prepare checks
this repository out into `.workflows` from GitHub at the local HEAD, so the
working tree itself is not what runs, the pushed commit is. The script refuses
an unpushed or detached HEAD rather than letting the job fail inside act.
`WORKFLOWS_SMOKE_REPOSITORY` and `WORKFLOWS_SMOKE_REF` pick another consumer.

Runs from different worktrees can overlap. act's artifact server would take
the fixed port 34567 and a second run would die on "address already in use";
the script gives each checkout its own starting port (34567-35566, from a hash
of its path) and takes the first free one from there, or the one in
`WORKFLOWS_ACT_ARTIFACT_PORT`. A second run from the *same* checkout is refused
while the first is alive: act names its containers after the job and the
checkout's path, so the two would share them. When the run ends - passed,
failed or interrupted - the script removes the checkout's act containers and
volumes; a run killed outright leaves its lock behind, and the next run from
that checkout clears what it left before starting. The runner image is pulled
once, when it is missing, once per platform, and kept as
`smoke-local-runner:<platform>-<hash>` (remove that image to refresh it), not
on every run.

The jobs are Linux containers, so a Mac runs them too (arm64 natively; tested
with OrbStack). act's artifact and cache servers listen on `127.0.0.1`, which
the job reaches over the host network act gives it. act would otherwise pick
the host's default-route address, and behind a VPN that is the tunnel's own
address: the `build-info` upload then timed out after every step before it had
passed, and every cache restore and save timed out at about four and a half
minutes each, which was 19 of a 22-minute Prepare. A Docker that cannot reach
the host's loopback from a host-network container takes another address
through `WORKFLOWS_ACT_SERVER_ADDR`.

What it shows: the steps of the Linux jobs, in order, with the real scripts.
What it cannot show: the token a called workflow really receives (act hands
every job a full-scope token, so a `permissions` mistake looks fine - v0.6.1's
did), GitHub's tag and ref rules, and anything on a macOS runner. For those,
push a throwaway caller on a `scratch/*` branch and read the job's "Set up
job" log on GitHub before merging.

[nektos/act]: https://github.com/nektos/act

### Running the integration tests

The integration scenarios run the reusable workflows from this working tree,
in containers, on a Docker network with no route out
([decision 0027](docs/decisions/0027-integration-tests-sealed-network.md)):

```sh
make test-integration                  # the default set: every scenario under test/integration/scenarios but the slow ones
make test-integration SET=slow         # the slow set: the scenarios whose expect.json says "set": "slow"
make test-integration SCENARIO=hello   # one, whatever its set
make test-integration ARGS=--record    # refresh the recorded downloads, from empty act caches
make test-integration ARGS=--refresh-cache  # empty the act caches of the scenarios run, then run them
```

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
lock. A replay that then misses a removed entry says to record again.

`self-integration.yml` runs the default set every night on `ubuntu-latest`,
and on dispatch. It restores the recording store and the action mirrors with
`actions/cache`, keyed on what changes a recording (the template's commit and
migrations, `versions.json`, app-tooling's `package.json`, the workflows and
composite actions, the scenarios, the images and `scripts/integration/`);
without an exact hit, or with recorded sigstore metadata past its expiry,
`scripts/integration/nightly.sh` records first and then replays. The runner's
4 CPUs and 16 GB give one cell at a time with every act cache cold, about 40
minutes, so the job sets `INTEGRATION_RUN_LIMIT_SECONDS=0` (the 600 seconds a
laptop replay is held to) and is held to its 150-minute timeout instead. A
failed night uploads `.integration/`, without the run repositories, as
`integration-runs`.

Watch a run from a second terminal while it goes:

```sh
make watch-integration                 # the newest run under .integration/, redrawn each second until every scenario has a verdict
make watch-integration ARGS=--once     # one frame, then exit (exit status 0 unless a scenario failed)
make watch-integration ARGS='--run .integration/<run>'  # a given run, finished or not
```

Each scenario is one line: its **name**; its **state** (`queued` before its
`act.jsonl` has a line, `running`, then `PASS`, `FAIL`, `ERROR` for a setup
error, or `timeout`, from the `result` file its cell writes when it ends, or
`skipped` for one that needs KVM on a host without it); the
**time**, elapsed while it runs and the cell's duration once it ends, with
`/limit` when the cell's `limit` file says how long it may take
(`142s/300s`); and the **detail**, the job and step it is in while running or,
for one that did not pass, the first failing job and step and the reason in
its `result`. The header counts passed, failed, running and
queued scenarios. Without a terminal it prints plain frames. For a
container-level view (the cells' networks and containers),
[lazydocker](https://github.com/jesseduffield/lazydocker) is an optional extra.

It needs Docker running and nothing else: no pushed branch, no secret, and no
network once the images are built, the actions mirrored and the fixture
consumer's template fetched.
`scripts/integration/run.sh` makes the test authority (once per machine, under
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
  watcher and the summary alike):
  its own copy of the run's repositories (`git clone --mirror`, objects
  hardlinked) with the pinned consumer, the snapshot and the action mirrors,
  seeded from the scenario's `github.json` when it has one, and its
  `caller.yml` run under act, inside the act image, on the cell's network.
  Every job container gets that network, no Docker socket, and the cell's
  resolver sink as its DNS server.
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
three slowest scenarios. A `--record` run waits on the real registries, so over
600 seconds it only warns (`::warning::`), naming the same three. The slow
set has no whole-run limit. **Each scenario is stopped at its set's ceiling,
300 seconds in the default set and 1200 in the slow one**, or at its
`expect.json`'s `"timeoutSeconds": N` when that is lower, and fails as
`timeout`; the line that says a cell started names its limit. These ceilings
are for a warm act cache (below), one a run of the scenario filled to its end:
a cell whose act ended before its limit writes `.filled` into it. A cold one,
on the first run or after `--refresh-cache` or `--record`, gets the slow
set's 1200 seconds, since a job stopped at its limit never reaches the post
steps that save the cache. A run stopped at its limit leaves an earlier
`.filled` in place, so a scenario too slow on a warm cache stays held to 300. Judge the times
on a warm replay.

**Each scenario keeps an act cache of its own** across runs, in
`~/.cache/shared-workflows-integration/actcache/<scenario>/`, mounted into
its cell's act container and given to act as `--cache-server-path`. It is
what `actions/cache`, mise-action's and setup-node's caches talk to, so the
second run finds the pnpm store, mise's tools and Gradle's caches warm, as
CI's GitHub Actions cache is, and the first run on a machine, or after
`--refresh-cache`, is cold. It is one per scenario, never shared, because act
0.2.99's cache server keeps its index in one bbolt database (`bolt.db`) that
one process at a time holds locked. A run's cleanup leaves the caches;
`ARGS=--refresh-cache` empties those of the scenarios it runs, and
`ARGS=--record` does the same, so what it records is everything a cold run
asks for. The slow set builds Android once: `publish-internal` calls `build-android.yml`
itself and asserts its artifacts, so there is no scenario of its own for it.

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

The **fake GitHub** (`scripts/integration/fake-github.mjs`) joins the network as
`github.com`, `codeload.github.com`, `api.github.com` and `uploads.github.com`,
and serves those repositories: git over smart HTTP through `git http-backend`
(protocol v2, and pushes, each recorded in its state, which `GET /__state`
returns), `codeload.github.com/<owner>/<repository>/tar.gz/<ref>` as
`git archive` under `<repository>-<sha>/`, and the two API routes
`actions/checkout` asks before it clones: the repository, with its default
branch from the bare repository's `HEAD`, and its hash algorithm. A release
download (`github.com/<owner>/<repository>/releases/download/...`) is forwarded
to the package proxy, which records and replays it like any download; the
proxy answers `github.com` for those paths alone. Anything else, on any of its
hosts, is a `501` logged as `undeclared`, and fails the scenario, naming it:

```text
FAIL release 1s: requests.undeclared: expected 0, got 1: POST api.github.com /graphql (act exited 1, its log: ...)
```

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
attestations on every run) is a warning naming it.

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
hanging. Any sink line fails the scenario, naming the host (`(no host)` when
the line names none):

```text
FAIL leak 1s: requests.sink: expected 0, got 1: DNS registry.example.org A (act exited 1, its log: ...)
```

A scenario that reaches a host on purpose lists it in its `sink-allowed`, one
per line: `hello` does, for the probe that proves the seal from inside its
job.

The package registries and release downloads (`registry.npmjs.org`,
`rubygems.org`, the Maven and Gradle hosts, `nodejs.org`, `pypi.org`,
`tuf-repo-cdn.sigstore.dev` (the sigstore trusted root mise-action refreshes
before it verifies mise's bundle) and the rest of the list in `scripts/integration/run.sh`) are answered by the
**package proxy** (`scripts/integration/package-proxy.mjs`), which joins the
network under each of their names. A run replays: the proxy answers from
`~/.cache/shared-workflows-integration/proxy/`, the status, headers and body
byte for byte, keyed on the method, the host, the path with its query
string and the request's `Accept` (lower case, without the spaces around `,`
and `;`), since npm serves one URL as an abbreviated or a full document by
`Accept`. pnpm asks one package abbreviated in one run and in full in
another, by what its restored metadata cache holds, so a replayed abbreviated
`registry.npmjs.org` request with no entry of its own is answered from the
full document of the same URL, a superset of it (never the other way round),
and so is a `*/*` request, which the registry answers with that document.
Each `recorded`, `recorded-earlier` and `missed` line of `requests.jsonl`
carries the `accept` and the `key` it was keyed on, so a miss can be set
beside its recording. Nothing in the run has a route out. `ARGS=--record` gives the
proxy alone a second, ordinary network for the run, through which it asks
the real hosts and stores every answer below 500 (a 404 included, since
Gradle and Maven probe for files that are not there), following redirects to
hosts on its list. A request it has not recorded, or one for a host off its
list, fails the scenario, naming it:

```text
FAIL npm 1s: requests.missed: expected 0, got 1: GET registry.npmjs.org /is-number (run make test-integration ARGS=--record) (act exited 1, its log: ...)
```

Recording asks the registries for every body unencoded, so the cache holds
it as any client can read it. Each cell's proxy asks upstream once per entry:
a request for an entry it is recording waits for that recording, and a later
one is answered from it and logged `recorded-earlier`. Every job of a cell
asks for the same ~2,700 full npm documents, over a gigabyte unencoded, and
asked once per job they filled the line until pnpm gave up on 30 MB tarballs
after its 60-second request timeout (`error decoding response body`).

**The verdict is `scripts/integration/assert-run.mjs`'s, not act's exit
status.** Once act ends, the run writes the cell's `github-state.json` (the
fake GitHub's `GET /__state?repository=<consumer repository>`, read from
inside the cell) and its `ota-state.json` (the OTA fake's `GET /__state`: each
platform's updates with their branch, runtime version and status, and every
manifest asked for with what was served), and checks the scenario's directory
against its `expect.json`: the jobs' results, the artifacts, the GitHub state,
the OTA state (`"ota": {"ios": [...], "android": [...], "manifests": [...]}`,
each entry matched by the fields it gives) and the
request counts, where the sink (beyond `sink-allowed`), the stores sink, and
the proxy's and the fake GitHub's `missed`, `denied`, `undeclared`, `error`
and `upstream-error` lines all default to 0. An answer upstream cut short
partway through its body (an `upstream-error` with a status below 500 and a
`reason`) is not counted when a later line for the same method, host and path
in that cell was answered (`recorded`, `recorded-earlier`, `replayed` or
`served`): the client retried and got it. A cut with no such retry, a 5xx and
an unreachable upstream still count. So a scenario that expects a job
to fail passes when it fails; the result line still names act's exit status
beside any failure.

Each run writes `.integration/<UTC run id>/` (gitignored): `fakes/<name>.jsonl`
with every request the setup cell's fakes saw, and per scenario its cell's
`fakes/`, `repos/`, `cell.log` (everything the cell printed), `act.jsonl`
(act's `--json` log), `artifacts/`, `github-state.json`, `ota-state.json`, `verdict.json`
(assert-run's) and `requests.jsonl`, its own cell's fakes' lines (the proxy's carry an `outcome`: `recorded`, `recorded-earlier`, `replayed`, `denied`,
`missed` or `upstream-error`; the fake GitHub's `served`, `not-found`,
`forwarded`, `undeclared` or `error`), and `consumer-requests.jsonl`, the
lines from the fixture consumer's pin. The script exits 0 when every scenario passed, 1 when one failed (or the
default set went over 600 seconds) and 2 on a usage or setup error (an unknown
scenario, an unknown `SET`, Docker not running, a fake that did not start, an
`expect.json` assert-run cannot read). A caller, or a workflow it calls locally, with a job that
declares `services:` is such an error: act runs that job on a network of its
own, with a route out, so it cannot be sealed.

One run per checkout at a time: a second is refused while the first is alive,
and a run killed outright leaves a lock the next run clears, removing the
networks and containers it left. The run removes every cell's containers and
network when it ends, passes, fails or is stopped with Ctrl-C. Runs from
different checkouts can overlap. Every network ends in a number derived from
the checkout's path (a cell's is `integration-<run>-<scenario>-<number>`), and each
scenario's caller runs under a file name of its own, since act names its job
containers after the workflow (so a caller has no top-level `name:`; the
script refuses one). The one thing they share is the `act-toolcache` volume,
whose name act 0.2.99 fixes: each run removes it before it starts and after
it ends, and Docker refuses while another run's job is using it. A job
therefore starts with that tool cache empty or holding what a job of a run
still in flight put there, never anything older. `make test-smoke-local` uses
the same volume, so its jobs find it empty after an integration run. It is not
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
  `test/consumer-contract.bats` fails until it has one. From the next release,
  every consumer's `Contract` job then requires `make ci` to reach it, and fails
  a consumer whose `make ci` runs a gate no CI step does. It used to be a
  comment, and four gates ran locally and in no CI job at all.
- **A change to a script the consumer also ships** — today
  `scripts/release/resolve-version.sh` and `scripts/release/build-info.sh` —
  has to move both copies. They are contract-identical, not byte-identical. The
  consumer's own tests compare its copy with this one through `$WORKFLOWS_DIR`,
  so a change here that the consumer's copy does not follow turns the
  consumer's CI red on its next run.
- **A tool version bump** is edited in `packages/app-tooling/versions.json`
  alone; `node scripts/self/render-versions.mjs --write` then generates
  `scripts/lib/versions.sh` (and its package copy) and the `[tools]` block of
  `.mise.toml` from it. Only the workflow input defaults that mirror a pin are
  moved by hand, in the same change; `make check-version-pins` fails on a
  generated file that has drifted and on a default that disagrees.
- **A change to an Expo preset** (`packages/app-tooling/expo/`) keeps its test green: the test
  evaluates the template's file as it was and the file it becomes
  (`packages/app-tooling/fixtures/template/<tool>/`), and the change has to
  keep producing the template's configuration, or say in the PR what the
  template has to change with it. The consumer guide shows each `future.*`
  file, and `package.test.mjs` fails until both move together.
- **A new `##`-documented make target** needs a row in the `AGENTS.md` command
  table, and vice versa — `test/docs-contract.bats` checks both directions.

## Pull requests

Fill in the template checklist honestly. Keep PRs reviewable; split mechanical
churn into its own commit. If a change is breaking for a repo pinned at `@v0`,
say so in the PR body — the pin is the only thing standing between a mistake
here and every consumer's CI.

Releases are automated: release-please keeps a release PR open on `main`, and
squash-merging it cuts the version and re-points the moving `v0`/`v0.<minor>` tags.
Never move a tag or edit a version by hand. There is one release PR per
component (the workflows and `@blinkbitcoin/app-tooling`), and every push to
`main` rebuilds each open one on that `main` (`always-update` in
`release-please-config.json`), so merging one never leaves the other
conflicting. Each rebuild dismisses an approval: approve a release PR right
before merging it. When `@blinkbitcoin/app-tooling` releases, the
`Publish app-tooling` job in `self-release.yml` runs `make test-package` and
`make test-fastlane` first: the release PR's CI is the gate, and this is the one
that still holds when a merge skipped it.

It then packs the package once (`scripts/self/pack-app-tooling.sh`), attests
that tarball with `actions/attest-build-provenance`, and publishes the same
tarball to GitHub Packages, so what installs is byte for byte what was
attested. `npm publish --provenance` would be simpler, but it signs only for
registry.npmjs.org. How a consumer verifies it is in the package's README
([Verifying a release](packages/app-tooling/README.md#verifying-a-release)).
