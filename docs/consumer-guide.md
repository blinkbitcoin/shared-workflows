# Consumer guide

How a React Native (Expo) app consumes the reusable workflows and scripts in
this repo.

Setting an app up for the first time? [Start here](../README.md#start-here),
in the README, takes a new app (from the template) or an existing one to its
first green CI run, with the repository settings it needs. This guide is the
reference behind it.

## 60-second start

0. Run `pnpm exec check-contract` in your repo to see what this family will
   need from it — see [The contract check](#the-contract-check). `check.yml`
   runs the same thing on every push. The package comes in as a git dependency
   at your pin ([One commit everywhere](#one-commit-everywhere)); in an app that
   has none of it yet, [sync-tooling](#sync-tooling) adds it, and steps 1 and 2
   with it. If your app was **not** generated from the template, start at
   [adopting-an-existing-repo.md](adopting-an-existing-repo.md) instead.
1. Add `.github/workflows/ci.yml` (below) to your app repo.
2. Make sure your `package.json` has the scripts listed in [Script
   contract](#script-contract). Most of the toggles that call them default to
   **on**, so "optional" means "you can switch the gate off in your caller", not
   "you can leave it out and nothing happens": a repository with none of them
   goes red on nine checks at once. Step 0 tells you which, and `--skeleton`
   prints both ways out.
3. Push. `checks` and `unit` run on every PR; `e2e` (Android by default) runs
   after them.
4. Add `ci-web.yml` and `cd-web.yml`, `pr-closed.yml`, `pr-title.yml` if you want those too (all
   below). They call `build-web.yml`, `pr-closed.yml` and `pr-title.yml`.

That's it — every job self-checks-out this repo into `.workflows/` and reaches its
scripts through `$WORKFLOWS_DIR`; you never reference anything under `scripts/` or
`.github/actions/` directly.

## Versioning

Pre-1.0: this repo is versioned by
[release-please](https://github.com/googleapis/release-please) starting at
`0.1.0`, and the moving major tag is **`v0`** (moved to the tip of each
`0.x.y` release by `self-publish.yml`'s `major-tag` job / `scripts/self/tag-major.sh`).

**Pin every call to a release's full commit SHA, with its version beside it**
(decision app-0024, [One commit everywhere](#one-commit-everywhere)), as in
`uses: blinkbitcoin/shared-workflows/.github/workflows/check.yml@3ec826bdaf20eaed38774915bd9924ca447c9538 # v0.34.0`.
The examples in this guide pin `v0.34.0`; take the newest release's commit
(`git ls-remote https://github.com/blinkbitcoin/shared-workflows refs/tags/vX.Y.Z`).
`@blinkbitcoin/app-tooling` comes in at that same commit, so CI and a laptop
run one version. A tag or a branch (`@v0`, `@v0.30`, `@main`) is refused by
the contract's `one-pin.one-commit` row: it moves on GitHub's side, so CI would
run whatever it points at that day while the package stays on its commit.
Dependabot moves the SHA and its `# vX.Y.Z` comment, and `pnpm exec
fix-tooling-pin` moves the package with it on the same pull request.

A release here is six steps and two force-pushed tags:

```mermaid
flowchart TD
  merged["feat or fix merged on main"]
  tested{"self-release.yml, release job: did the merged release's code pass the integration scenarios on main?"}
  held["held back: nothing is tagged"]
  scenarios["self-integration.yml: every scenario, on that push"]
  release["self-release.yml, release-pr job (pr-release.yml)"]
  pr["release PR: chore(main) release X.Y.Z"]
  tag["tag vX.Y.Z and its GitHub release"]
  notes["self-publish.yml at the tag, store-notes job: pr-store-notes.yml against the template, dry run"]
  major["major-tag job, scripts/self/tag-major.sh"]
  moving["v0 and v0.&lt;minor&gt;"]
  dependabot["Dependabot: a pull request moving the consumer's SHA pins"]
  run["the consumer's run on that pull request"]
  merged -->|"push to main"| tested
  tested -->|"yes: scripts/self/release-tested.sh"| tag
  tested -->|"nothing waits any more"| release
  tested -->|"not yet, or they failed"| held
  merged -->|"push to main"| scenarios
  scenarios -->|"ended: asked again"| tested
  release -->|"opens, or rebuilds on each push"| pr
  pr -->|"squash merge, push to main"| tested
  tag -->|"the release commit"| notes
  notes -->|"passed; a failure leaves the tags where they were"| major
  major -->|"git push -f to that commit"| moving
  tag -->|"a new release"| dependabot
  dependabot -->|"fix-tooling-pin, then reviewed and merged"| run
```

**A release here reaches an app only through a pin bump the app reviews.**
Moving `v0` changes no app: each app moves when it merges the pull request
that moves its SHA. That pull request is where a release first runs inside an
app, so read its checks before merging. No release is tagged before its code
passed every integration scenario (`self-integration.yml`): the Linux and
Android release workflows run for real, against fakes of every outside service. The iOS
builds and the E2E suites run weekly against the template (`self-smoke.yml`),
and that run holds no release back. After a release here, the
family watches the template's bump and its `CD / Internal` run, the first run
of the whole release pipeline against real services.

### Moving to a version that added the docs gate

`check.yml`'s `docs` input defaults to **on**, and `run-script.sh` fails
hard when the named script is absent. So adopting a version of this repo that
carries it means one of two things in the consumer: add a `"check:docs"`
script to `package.json`, or pass `docs: false` in the caller. This is
the first default-on toggle whose script is not simply the tool's own command
(`check:types` is `tsc`, `check:spell` is `typos`), so it is the one worth
checking before you move the pin.

### Moving to a version that pins Xcode 27 and Android 37

A caller written from the guide of release 0.30.0 or older has to follow each
change below, all in the same pin bump. The list is every input that was
removed, renamed, retyped or re-defaulted in a reusable workflow, every
variable, secret or permission a caller now has to provide, and every required
`contract.json` row added since 0.30.0, grouped by where the change lands.

**Every workflow**

- **The macOS runner.** Every `macos-runner` default moves from `macos-26` to
  `xcode-27`, and an empty `xcode-version` now selects the Xcode
  `versions.json` pins (27.2) instead of the image's default:
  `scripts/native/select-xcode.sh` stops the iOS job, naming the label to use,
  when the runner has no `/Applications/Xcode_27.2.app`. A caller that
  hard-codes the old fallback, `${{ vars.MACOS_RUNNER || 'macos-26' }}`,
  passes `macos-26` explicitly, so the new default never reaches it and its
  `build-ios.yml` and `test-e2e.yml` iOS jobs fail. Change each such line to
  `${{ vars.WORKFLOWS_MACOS_RUNNER || 'xcode-27' }}` (as in
  [Consumer `ci.yml`](#consumer-ciyml)), and rename a `MACOS_RUNNER`
  repository variable you set to `WORKFLOWS_MACOS_RUNNER`, with a label whose
  image has Xcode 27.2, or delete it. The new `hosted-runner.macos-runner`
  contract row fails the `Contract` job on the pin bump's pull request,
  naming each such line, so it is found before a run reaches the iOS jobs
  ([The macOS runner](#the-macos-runner)).
- **The permissions each calling job grants.** The new
  `caller-permissions.reusable-workflows` row holds every job that calls a
  shared workflow to the scopes `caller-permissions.json` lists for it. The
  older guide's `cd-production.yml` granted neither `pages: write` nor
  `id-token: write`: add both to the job calling `publish-production.yml`,
  with `web` off too, since GitHub checks the `web` job's permissions before
  the run starts. A job calling `build-web.yml` grants the same two, with
  `deploy` off as well ([The permissions a caller grants](#the-permissions-a-caller-grants)).

**`test-e2e.yml`**

- **`ios-configuration`.** Its default moves from `Debug` to empty, which
  chooses by the native stack
  ([decision 0029](decisions/0029-ios-e2e-configuration-by-stack.md)). **An Expo
  app's iOS E2E becomes a Release build**: it embeds its bundle and starts
  without Metro or the dev client, whose manifest request a hosted macOS runner
  does not answer within the dev client's 10 seconds. A Release bundle reads
  `.env.production`, so pass the values your E2E needs, such as your mock API's
  URL, in `environment-variables`, or pass `ios-configuration: Debug` to keep
  the old behaviour. A bare app stays on Debug. Android is unaffected.
- **`android-api-level`.** Its type moves from `number` to `string` and its
  default from `34` to `'37.0'`, the system image as Google names it. A
  caller that passes `34` asks for an older emulator than the one the family
  pins; drop the line to take the default, or pass a quoted string.
- **`maestro-version`.** Its default moves from `2.10.0` to `2.12.0`. The
  pinned checksum is now 2.12.0's, so a caller that passes
  `maestro-version: 2.10.0` without its own `maestro-sha256` fails at the
  install; drop the line.

**`build-android.yml`**

- **`bundletool-version`.** Its default moves from `1.17.2` to `1.18.3`. A
  caller that passes `1.17.2` keeps the older jar; drop the line.

**`publish-ota.yml`, and the OTA inputs of `publish-internal.yml`,
`publish-beta.yml` and `publish-production.yml`** (only with OTA on;
[`docs/ota.md`](ota.md) has the setup)

- **`rollout`** (`publish-ota.yml`). It takes 1 to 100, and its default
  moves from `0` to `100`, every device. `0` is refused, so a caller written
  as `${{ fromJSON(vars.OTA_ROLLOUT || '0') }}` fails every publish while
  `OTA_ROLLOUT` is unset: change the fallback to `'100'`, and set an
  `OTA_ROLLOUT` that holds `0` to 1-100 or delete it.
- **`ota-cli-version`** (`publish-ota.yml` and the three pipelines). Its
  default moves from `''` to `3.2.8`, the `eoas` this release pins, and an
  empty value is still refused. Drop `ota-cli-version:
  ${{ vars.OTA_CLI_VERSION }}` from each pipeline caller, and delete an
  `OTA_CLI_VERSION` variable that names an older `eoas`: it overrides the pin.
- **`environment-variables`** (`publish-ota.yml`, new). A caller of
  `publish-ota.yml` alone, such as the hotfix caller, passes the same object
  as the pipeline callers; the pipelines forward their own to their OTA job.
- **`EXPO_APP_ID`**, a new repository variable: the app's EAS project
  identifier. Add `"EXPO_APP_ID":"${{ vars.EXPO_APP_ID }}"` to every
  `environment-variables` that carries `EXPO_UPDATES_URL`; `eoas` 3 refuses
  to publish without it.
- **The update server and its secret.** The server is now xprem 3.2.8 in
  simple mode ([`deploy/ota/`](../deploy/ota/README.md)), in place of
  expo-open-ota. `OTA_PUBLISH_TOKEN` becomes an Expo personal access token
  of the same Expo user as the server's `EXPO_ACCESS_TOKEN`, no longer one of
  the server's `EOO_TOKENS`, and `EXPO_UPDATES_URL` is the server's origin
  followed by `/manifest`.

**`package.json` and the repository's own files** (new required contract
rows; `pnpm exec sync-tooling` makes the package changes of the first four,
and each row's fix says the rest)

- **`dev-dependency-pins.package-json`** holds the shared npm packages at the
  versions this commit pins ([sync-tooling](#sync-tooling)).
- **`package-dep.expo-build-properties`** (Expo apps) needs
  `expo-build-properties`, with `app.config` exported through
  `withPlatformVersions` from `@blinkbitcoin/app-tooling/expo/platform-versions`
  ([Platform versions](#platform-versions)).
- **`no-copy.eslint-configuration`** fails on any `eslint.config.*` or legacy
  `.eslintrc*`: oxlint and
  Biome replace ESLint. `sync-tooling` deletes it with the ESLint-only
  packages; carry the repository's own rules to `oxlint.config.mts` or
  `biome.json`. The `ignores-workflows` row that read the ESLint
  configuration now reads `oxlint.config.mts`.
- **`no-copy.prettier-configuration`** fails on any `.prettierrc*` or
  `prettier.config.*`: Biome replaces Prettier, and `check:format` is
  `biome format .`. `sync-tooling` deletes it with any `.prettierignore` and
  the Prettier-only packages; carry the repository's own formatting options to
  `biome.json`.
- **`runtime-prereleases.package-json`** fails on a prerelease in
  `dependencies` or `optionalDependencies` unless the `dependencyAge` section
  of `app-tooling.json` names it with a reason; or pin a stable release
  ([Dependency age](#dependency-age)).
- **`file-mentions.android-release-signing`** (bare apps that release) needs
  the release `signingConfig` in `android/app/build.gradle` to read the four
  `ANDROID_UPLOAD_*` Gradle properties, falling back to the debug key when
  they are not set ([A bare app's release signing](#a-bare-apps-release-signing)).
- **`file.pnpm-workspace`**, **`file.commitlint-config`** and
  **`file.lefthook-config`** (from 0.34.0) need `pnpm-workspace.yaml`, a
  `commitlint.config.*` (not with `commits: false`) and a `lefthook.yml`;
  `sync-tooling` creates each one that is missing.

**The app itself**

- **The UIKit scene lifecycle.** An iOS app built with the iOS 27 SDK that has
  not adopted it does not launch: UIKit stops it with a breakpoint trap before
  any of its code runs, which an E2E run reports as an app that never asked
  Metro for its bundle. Expo SDK 58 adopts it in what prebuild writes, so an
  Expo app moves to SDK 58. A bare app adds a `SceneDelegate` that creates the
  window and starts React Native, takes deep links in
  `scene:openURLContexts:`, and is named in `Info.plist` under
  `UIApplicationSceneManifest`. `verify-ios`'s `scene-lifecycle` row fails a
  release build whose `Info.plist` has no `UIApplicationSceneManifest`; a
  manifest that names no delegate class passes, and the row says the app must
  then return its scene configuration from code.

Added, with nothing to change: `dry-run` on the three pipelines;
`app-env-file` and the `APP_ENV_FILE` secret on `build-ios.yml`,
`build-android.yml` and `publish-internal.yml`; and
[`check-dependency-age.yml`](#check-dependency-ageyml).

## The contract check

`check.yml`'s `Contract` job runs one script — `check-contract` — against
your repository and reports **everything** this family will need from it, before
any of the gates that would each die on their own.

It exists because the gates are good at explaining one failure and structurally
incapable of explaining nine. Each runs in its own job and stops at the first
thing it cannot find, so a repository that does not yet satisfy the contract
learns it serially: a screen of parallel reds, each correct, and then the next
missing piece one push later. The check collapses that into a single report.

```
FAIL  check:docs: no "check:docs" script in package.json. Fix: Add a "check:docs"
      script deciding what 'docs are in order' means for your repository, or pass
      docs: false in your caller.
warn  check:audit: no "check:audit" script in package.json. Fix: Without a
      "check:audit" script, shared-workflows runs its own scripts/checks/audit.sh,
      which is `pnpm audit` alone - no lockfile provenance check.
```

Two levels, and the difference matters:

- **blocked** — a gate you asked for cannot run. The job fails.
- **degraded** — this repo has a fallback, so the gate still runs, just not the
  one you defined. The job does not fail. `check:expo-health`, `check:audit`,
  `check:ci`, `check:secrets` and `check:generated` are the five scripts that degrade; see
  [Script contract](#script-contract) for why that seam exists.

The same run also holds **every call your workflows make to this family** to
the interface the called workflow declares at the pinned version
(`packages/app-tooling/interfaces.json`, rendered from the workflows by
`scripts/self/render-interfaces.sh`): an input it does not declare, a required
input left out, a literal of the wrong type, an undeclared secret, or an output
it does not produce. Each is a blocked finding named by file and job, such as
`cd.yml: store -> publish-store.yml: does not pass version, which
publish-store.yml requires`. GitHub checks these only when a run starts, after
the change merged, and a renamed output never fails at all: it reads as empty.
A `with:` or `secrets:` written as an inline mapping is skipped, not guessed at.
Each calling job is also held to the permissions the called workflow needs
([The permissions a caller grants](#the-permissions-a-caller-grants)).

**It is your repository that fails, never this one.** The check runs in your
CI, from the version of shared-workflows your caller pins, so moving to a new
pin is also when a new requirement starts to apply. shared-workflows' own CI
never checks out a consumer. It tests the checker against fixture consumers and
holds `contract.json` to its own workflows:

```mermaid
flowchart LR
  subgraph app["your repository"]
    pr["a push or a PR"]
    caller["ci.yml calls check.yml@&lt;sha&gt; # vX.Y.Z"]
    tree["package.json, Makefile, .mise.toml,<br/>the callers' with: toggles, fastlane/,<br/>whether git tracks ios/ and android/"]
  end
  subgraph run["your Checks run"]
    contract["Contract job"]
    gates["every other Checks job"]
  end
  subgraph shared["shared-workflows at the pinned commit"]
    data["contract.json"]
    checker["check-contract.mjs"]
  end
  subgraph self["shared-workflows' own CI"]
    fixtures["fixture consumers, aligned and misaligned"]
    bind["contract.json against its own workflows"]
  end
  pr --> caller --> contract
  contract -->|"checks out .workflows at job.workflow_sha"| checker
  data --> checker
  tree --> checker
  checker -->|"a requirement you do not meet: your PR fails"| gates
  fixtures --> checker
  bind --> data
```

Beyond scripts and files, it holds two things together that only your
repository can see:

- **`make ci` and CI run the same gates**, in both directions. Every package
  script the check and test-unit workflows run for your caller must be reachable
  from `make ci`. Every target `make ci` reaches with a recipe of its own must
  be run by CI, named like a script CI runs or running only pnpm scripts CI
  runs. No `Makefile` or no `ci` target, and both are skipped.
- **Your lanes read only the `APP_REVIEW_*` names `publish-store.yml` passes.**
  A name it does not pass is always empty on a runner.

**It only reports what applies to you.** It reads your own `.github/workflows/`
first: a repository that never calls `test-e2e.yml` is not told it is missing
`.maestro/`, and a gate you passed `false` for is not a finding. Which workflow
switches on which group of requirements is data too: each of `contract.json`'s
`profiles` lists the workflow files that switch it on (`checks` is `check.yml`,
`release` is the release builds, `publish-store.yml`, `publish-ota.yml` and the
four pipelines), and a repository that calls none of them is held to the profiles marked
`withoutCaller`, `checks` and `unit`. `contract.schema.json`, shipped beside
it, is the file's shape.

A toggle wired to an expression — `types: ${{ vars.TYPES }}` — is
neither. This job gates the ten gate jobs in `check.yml`, so blocking all of
them because a repository variable could not be read here would be a false
failure, and staying quiet would hide a real one. Such a finding is reported as
degraded and never blocks, with the reason saying so.

It runs **before** the `setup` action, which is the point: a missing `.mise.toml`
or `pnpm-lock.yaml` is exactly the kind of thing that otherwise surfaces as
`missing command: pnpm`, several steps away from its cause. So it uses nothing
but the runner's own node — no pnpm, no installed dependencies — and git, to
see which directories your repository tracks.

### Expo or bare React Native

The family serves two kinds of app, and some requirements belong to one of
them only. An **Expo** app generates `ios/` and `android/` with a prebuild and
never commits them; a **bare** React Native app commits them as source. Which
one your repository is, its *native stack*, is resolved the same way
everywhere — the contract check, `check.yml`'s `expo-health` gate, the
`bundle` and `mobile` scanners and the native build workflows:

1. the `native-stack` input, when your callers pass one (`expo` or `bare`);
2. otherwise `expo`, when `package.json` lists `expo` in `dependencies` or
   `devDependencies` **and** git tracks nothing under `ios/` (it is absent, or
   gitignored);
3. otherwise `bare`.

The report's first line says which it found and why — `native stack: bare (expo
is not a dependency in package.json)` — and so do the job summary and the
`--skeleton` output. A row of `contract.json` may carry `"stack": "expo"` or
`"stack": "bare"`. Rows without it apply to both; a row for the other stack is
reported as skipped, with the reason, the way a gate you switched off is.

| Stack | Rows only it is held to |
| --- | --- |
| `expo` | `check:expo-health` (the `expo-health` gate), an Expo config (`app.config.*` or `app.json`) for `test-e2e.yml` and the builds, `@expo/fingerprint` for the release, `expo-build-properties` for `check.yml` |
| `bare` | `ios/` committed to git when `test-e2e.yml` builds iOS (`ios: true`) or you call `build-ios.yml`; `android/` committed when `test-e2e.yml` builds Android (its default) or you call `build-android.yml`; a release `signingConfig` in `android/app/build.gradle` that reads the `ANDROID_UPLOAD_*` properties, for the release |

The checker reads `native-stack` from your callers' `with:` blocks, and
`check.yml` also hands its own input to the check, which covers a value wired
to an expression. Two callers passing different literal values is an error: a
repository is one stack. Pass the input when the detection is wrong for you,
such as a bare app that keeps `expo` as a dependency for its modules but
commits no `ios/` yet.

The release rows read the Fastfile and the lanes from your callers'
`fastlane-directory` the same way (`fastlane` when none passes one, or only an
expression), so a `mobile/fastlane` is checked where the lanes run. Two callers
passing different literal values is an error too: a repository has one
Fastfile.

An app in a subdirectory is checked there. The checker reads your callers'
`working-directory` the same way (the repository root when none passes one, or
only an expression; trailing slashes dropped) and reads everything else under
it: `package.json`, the mise config, the Makefile, `pnpm-lock.yaml`, the files
and directories the requirements name, what git tracks under `ios/` and
`android/`, and the `fastlane-directory`, which is relative to it as in the
workflows. Only the callers themselves are read from the repository root, where
GitHub reads them. Two callers passing different literal values is an error: a
repository has one app directory.

### Running it yourself

It ships in [`@blinkbitcoin/app-tooling`](../packages/app-tooling), so you can get
the same report before you push. The package is a git dependency at the commit
your callers pin ([One commit everywhere](#one-commit-everywhere)), never a
registry copy; [sync-tooling](#sync-tooling) adds it to an app without it:

```sh
pnpm exec check-contract              # this repository
pnpm exec check-contract --skeleton   # ...and the package.json and
                                               #    caller changes that clear it
```

`--json` gives the same findings machine-readably. `--profile checks,unit`
overrides the workflows it infers from your callers, which is what to use before
you have written a caller at all. `--native-stack expo` or `--native-stack bare`
overrides the stack, as the input does.

### Trying it against a real run

`check-contract` predicts; the [Smoke](../.github/workflows/self-smoke.yml)
workflow in this repository actually runs. It takes any repository and ref, so
you can point it at yours before you have committed a caller at all:

```sh
gh workflow run self-smoke.yml -R blinkbitcoin/shared-workflows \
  -f repository=your-org/your-app -f ref=main -f contract-only=true
```

`contract-only=true` stops after the contract check — seconds, and no runners
spent on gates that cannot pass yet. Drop it for the full suite (Checks, Unit
and the Android E2E). A run naming your repository runs it alone: the
template's Prepare and Build iOS, and the bare test app's jobs, run only on a
run of the template itself. A private target needs a `SMOKE_TOKEN` secret; see
[Secrets policy](#secrets-policy).

### The contract is data

Every requirement lives in
[`packages/app-tooling/contract.json`](../packages/app-tooling/contract.json) —
what wants it, which input switches it off, whether a fallback exists, and the
fix. The contract table in
[adopting-an-existing-repo.md](adopting-an-existing-repo.md) is generated from
it, and a test fails when the two differ. A requirement of
a kind the checker has no check for fails the contract check outright, naming
it, rather than being skipped.

### No copies of this family

Most requirements say what your repository must have. The `no-copy` ones say
what it must not: a file this family already ships, whether as a program in
`@blinkbitcoin/app-tooling` or as a script the workflows run. Nothing compares
a copy with its original, so a copy drifts, and the next fix lands upstream
and never reaches it. A copy blocks the contract check, and the fix names the
program to call instead.

Each `no-copy` requirement lists the paths a copy has had in a consumer. The
list grows as each copy is deleted, so a deleted copy cannot come back. It is
not a way to find copies nobody has named yet. The rule for those is the same:
anything that would serve a second app belongs in this repository, and a
consumer calls it. That includes the pipeline itself, not just scripts: which
jobs run, in what order, behind which gates, and what they are called.

### One commit everywhere

Every call pins shared-workflows to the same full commit SHA, with its
`# vX.Y.Z` beside it. `@blinkbitcoin/app-tooling` and any other package of this
family come in as git dependencies at that same commit:

```json
"@blinkbitcoin/app-tooling": "github:blinkbitcoin/shared-workflows#<sha>&path:/packages/app-tooling"
```

One commit covers both, so a laptop runs the same contract, tool table and
release scripts that CI runs. Dependabot moves the `uses:` pins and cannot move
the package with them, so on its pull request run `pnpm exec fix-tooling-pin`.
It moves every package to the pin and relocks, then runs [sync-tooling](#sync-tooling)
from the package it just installed, so the shared npm versions of the new
commit come in the same pull request. Until it runs, the contract's
`one-pin.one-commit` row blocks. The row takes the lockfile entry at that exact
commit with whatever peer suffix pnpm writes after it, a hash or the peers
themselves nested, so no `peersSuffixMaxLength` setting is needed for it.
When codeload.github.com is slow to answer, pnpm 12 takes the commit through
git instead (`version: git+https://github.com/...` in the lockfile) without a
word, and keeps it on every later install; the row names that case, and
`pnpm update @blinkbitcoin/app-tooling` takes the tarball again.
`pnpm exec check-lockfile` allows exactly that one git source in the lockfile
and nothing else from outside the npm registry.

A call on a tag or a branch fails the row: a tag moves, so no package can be
held to it. Pin the release's commit SHA instead.

### The macOS runner

Every iOS job selects the Xcode `versions.json` pins (27.2), and
`scripts/native/select-xcode.sh` stops the job on a runner without
`/Applications/Xcode_27.2.app`. Every `macos-runner` default is `xcode-27`,
the GitHub-hosted image that has it, so a caller that passes nothing is
already right. The `hosted-runner.macos-runner` row blocks a caller that
passes an older hosted image instead: any `macos-*` label (`macos-26`,
`macos-15`, `macos-latest`, `macos-26-xlarge`) or another `xcode-*` one,
whether as the value or as a string inside its expression, the fallback of
`${{ vars.MACOS_RUNNER || 'macos-26' }}` included. The finding names the file,
the job and the value. `xcode-27`, its larger sizes (`xcode-27-xlarge`), a
self-hosted label such as `macmini`, and an expression with no hosted label in
it, such as `${{ vars.WORKFLOWS_MACOS_RUNNER }}`, all pass: what a repository
variable holds is decided at run time, and a self-hosted Mac is yours to
provision ([`docs/runners.md`](runners.md), "A self-hosted Mac").

### The permissions a caller grants

A called workflow can only narrow the token its caller hands it, never widen
it. A job that grants less than the called jobs declare gets a run GitHub
refuses before any job starts, with no job log to read; one that grants less
than a step needs gets a 403 in that step. The
`caller-permissions.reusable-workflows` row blocks both before the change
merges. For every job that calls a shared workflow it reads what that workflow
needs from `caller-permissions.json`, generated from the workflows and shipped
beside `contract.json`: the scopes GitHub checks before the run starts, and the
ones a step needs only when you pass an input (`build-prepare.yml` needs
`contents: write` when `reserve-tag` is true). An input you leave out takes the
workflow's default.

The grant it holds that against is the job's own `permissions:`, else the
workflow's top-level one. A job's block replaces the top-level one rather than
adding to it, so a job that grants `pages: write` and nothing else has no
`contents: read`. `read-all`, `write-all`, `{}` and a one-line
`{ contents: write }` are read as GitHub reads them, and `write` covers `read`.
A file that declares no `permissions:` at all runs with whatever the
repository's default token setting gives; the check reads that as GitHub's
default for a new repository (`contents`, `packages` and `metadata` read), and
the finding says so. Declare permissions instead, as every caller in this guide
does.

Each finding names the file, the job, the called workflow, the scope, the level
it needs and the level the job grants, and for a need that depends on an input,
the input and the step that needs it:

```
FAIL  permissions each calling job grants: cd-production.yml (job production,
      calling publish-production.yml) needs pages: write, and grants pages: none
      (the job's permissions:). Fix: Give each job that calls a shared workflow a
      permissions: block granting at least the level the finding names ...
```

An input passed as an expression (`reserve-tag: ${{ inputs.reserve }}`) is
decided only by the run, so the finding reads "may need" and still blocks: the
run that sets it to true is the one that would fail. A called workflow the
table does not list is not checked.

### sync-tooling

`pnpm exec sync-tooling` brings an app to what this family shares, then
installs. The first run sets an app up; every run after it is the update, and
`fix-tooling-pin` runs it on each pin bump, so nobody has to.

In a repository that has none of it yet, one command, with nothing installed
first but Node 22.12 or later and any pnpm (`corepack enable` brings one; npm cannot
install a package from a folder of a repository). It writes `.mise.toml`,
a new one naming node and pnpm at their major versions, for `mise install` to
install; an existing one keeps its own node and pnpm lines:

```sh
pnpm dlx --package="github:blinkbitcoin/shared-workflows#v0&path:/packages/app-tooling" sync-tooling
```

- **pnpm, from npm, yarn or bun.** An app on another package manager (its
  lockfile, or `packageManager`) is moved first: `packageManager` set to the
  pnpm that runs, npm or yarn `workspaces` into a new `pnpm-workspace.yaml`,
  the unambiguous calls in its scripts made pnpm's (`npm run x` and `yarn x`
  to `pnpm x`, `npx y` to `pnpm exec y`, `npm ci` to
  `pnpm install --frozen-lockfile`), and the lockfile converted with
  `pnpm import`, which keeps every version npm or yarn resolved. Then the old
  lockfile and `node_modules` go. bun's lockfile has no importer, so a bun app
  is resolved afresh within its ranges. What needs a human is a note: a script
  that still calls another manager, npm `overrides` (pnpm's syntax differs),
  and yarn's or bun's own settings files.
- **This package**, when the app lacks it: added at the commit the app's own
  workflows already call shared-workflows at, so the package and the `uses:`
  lines are one commit and the contract's `one-pin` row holds. A full SHA is
  taken as it is, with no request to GitHub; a tag or branch is looked up with
  `git ls-remote`; an app whose workflows call none gets `v0`. Workflows that
  call two refs stop the run with exit 2, naming each `uses:` line: move them
  to one ref, or give `--ref`. `--ref REF` takes `REF` instead, and re-pins an
  app that has the package already; when the workflows call another commit,
  the run names each `uses:` line to move to it (it does not edit them). The
  package is then installed; the run goes on in the installed copy, so the work is done by the
  pinned version whatever copy started it. `--from DIR` takes it from a local
  clone instead ([below](#trying-an-unreleased-app-tooling-locally)).
- **ESLint, which oxlint and Biome replace.** An `eslint.config.*` (`.js`,
  `.mjs`, `.cjs`, `.ts`, `.mts` or `.cts`) or a legacy `.eslintrc*` (the
  `.eslintrc.js` React Native's own template writes) is deleted with any
  `.eslintignore`, an `eslintConfig` key leaves `package.json`, and `eslint`,
  `eslint-config-expo`, `globals`, every other `eslint-config-*` and
  `eslint-plugin-*`, every scoped `@scope/eslint-config*` and
  `@scope/eslint-plugin*` (`@react-native/eslint-config`), every
  `@eslint/*` and `@typescript-eslint/*` package, `typescript-eslint`,
  `@babel/eslint-parser` and `@babel/eslint-plugin` are dropped from
  `dependencies` and `devDependencies`. `eslint-plugin-expo` stays: the oxlint preset loads it
  as a JavaScript plugin. `globals`, `typescript-eslint` and `@typescript-eslint/*`
  stay too while a file other than the ESLint configuration imports them (a
  browser script's environment, a codegen script's parser), and the run names
  that file. A script that
  still runs `eslint` would fail once it is gone (and knip reports the binary
  unlisted), so it is rewritten: a script with a shared command takes it
  (`check:lint` becomes `biome lint . && oxlint --deny-warnings .`, and
  `fix:lint` becomes `biome check --write . && oxlint --fix --deny-warnings .`),
  and any other loses its `eslint` commands, the `&&`, `||` and `;` between the
  rest kept (`biome check --write . && eslint . --fix` becomes
  `biome check --write .`), or is deleted when it ran nothing else. `--check`
  and the doctor name each before a run removes or rewrites it, so carry the app's own rules
  to `oxlint.config.mts` or `biome.json` first (see
  [Adopting an existing repository](adopting-an-existing-repo.md#an-apps-own-eslint-rules)).
  The contract's `no-copy.eslint-configuration` row keeps a configuration from
  coming back.
- **Prettier, which Biome replaces.** Biome formats (`check:format` is
  `biome format .`), and an editor that finds a Prettier configuration formats
  with Prettier instead. So a `.prettierrc` (or its `.json`, `.json5`, `.yaml`,
  `.yml`, `.toml`, `.js`, `.cjs`, `.mjs`, `.ts`, `.cts` or `.mts` form, the
  `.prettierrc.js` React Native's own template writes among them) or a
  `prettier.config.*` (`.js`, `.cjs`, `.mjs`, `.ts`, `.cts` or `.mts`) is
  deleted with any `.prettierignore`, a `prettier` key leaves `package.json`,
  and `prettier`, every `prettier-plugin-*` and `prettier-config-*`, every
  `@prettier/*` package and every scoped `@scope/prettier-plugin*` and
  `@scope/prettier-config*` are dropped from `dependencies` and
  `devDependencies`. `eslint-config-prettier` and `eslint-plugin-prettier` go
  with ESLint above. `prettier` stays while a file other than the Prettier
  configuration imports it (a script that formats what it writes), and the run
  names that file. A script that still runs `prettier` is rewritten as one that
  runs `eslint` is (`check:format` becomes `biome format .`), after the ESLint
  rewrite, so `eslint . && prettier --check .` loses both and is deleted.
  `--check` and the doctor name each first, so carry the app's own formatting
  options to `biome.json` and the paths `.prettierignore` lists to its
  `formatter.includes` before a run. The contract's
  `no-copy.prettier-configuration` row keeps a configuration from coming back.
- **The platform versions**: a bare app's Gradle, Podfile and Xcode project raised
  to the latest Android SDK and the latest iOS as the minimum; an Expo app given
  `expo-build-properties`, and told to apply `withPlatformVersions` in its
  `app.config` (see [Platform versions](#platform-versions)).

- **The shared npm packages, at exact versions.** The linters, the commit,
  hook and unused-code tools, and for an Expo app its unit-test and health
  tools, at the versions `packages/app-tooling/sync/dev-dependencies/package.json`
  pins. Dependabot proposes a new patch once it is a day old and a new minor
  or major once it is 7 days old, no pin may be more than 90 days old while a newer
  release exists, and each bump
  releases the package; an app takes it with the shared-workflows pin. The
  contract's `dev-dependency-pins.package-json` row blocks while an app's versions
  differ, so leave these packages out of the app's own Dependabot configuration.
- **The packages tied to the Expo SDK** (`jest-expo`, `typescript`,
  `@types/react`, and `@expo/fingerprint` for an app that releases) are added
  with `expo install`, which picks the version the app's SDK expects, and left
  alone after that.
- **The scripts the contract requires**, and `prepare` (`lefthook install`,
  which installs the git hooks). Each one the app lacks gets the shared command,
  which runs a program of this package, a pinned tool or a target of the shared
  Makefile include (`check:ci` is `make check-ci`). A script the app already has is its own: one that differs
  from the shared command is named, never rewritten, and so is a `prepare`
  that does not install the hooks.
- **The configuration of each shared check**, when the app has none: a few
  lines over the shared preset, shown below. The rules come from the preset and
  move with the pin; the file is the app's from then on, for its own additions,
  and is never rewritten.
- **The CI callers**, the examples in this guide, each one the app lacks:
  `ci.yml` (checks, unit, E2E and badges; the bare one passes
  `native-stack: bare`; without the E2E job while `.maestro/` holds no flow,
  so the first run is not red on the contract's flows row, and the badges
  then report E2E skipped), `ci-code-scanning.yml`, `ci-dependency-age.yml`,
  `pr-title.yml`, `pr-closed.yml`, `ci-security.yml`, and `ci-web.yml` and `cd-web.yml` for an Expo app with
  `react-native-web`. A caller is created at the ref the app's own callers
  already pin (a full SHA with its `# vX.Y.Z`, as the one-pin rule wants); in
  an app with none, at this package's commit and the release tag on it (or, with a note,
  at the examples' own pin, a release commit with its `# vX.Y.Z`, when no
  release tag is there or git cannot list them). It is not created at all where the app already calls one of its workflows from a file of
  its own. The callers decide the profiles, so the run that creates them also
  brings what they need.
- **`security-settings.json`**, the package's defaults file as it is, for an
  app that calls `check-security.yml`.
- **The Makefile.** A new one is the starter below: the include of the
  package's `sync/app.mk`, which holds every shared target (setup, each gate,
  the security scanners, the verifiers, `help`), and a block between
  `# app-tooling:start` and `# app-tooling:end` with `check-code`, `check`
  and `ci` over the gates CI runs for this app, from its stack and its
  callers' toggles. The block is rewritten on every run, so `make ci` and CI
  agree, the contract's `make-ci-reaches-ci` and `ci-runs-make-ci` rows
  included. A Makefile that does not include `sync/app.mk` is the app's own and
  left alone, with a note saying how to adopt it. Set `SHELLCHECK_PATHS` before
  the include for directories besides `scripts/`, and put the app's own targets
  after the block. `check-make-target-names` and `check-docs`' command table
  spare the targets `sync/app.mk` defines: their names are decided here, and a
  target added there needs no `AGENTS.md` row in the app.
- **`.gitignore`**: a line for `.workflows/` and `.claude/worktrees/` when it
  ignores neither, appended under one comment.
- **`.mise.toml`**: the tools the shared hooks run (typos and gitleaks), at the
  versions `versions.json` pins, between `# app-tooling:start` and
  `# app-tooling:end` in `[tools]`. Those lines are rewritten on every run, and
  a line of the app's own for one of those tools moves into the block. A new
  file also gets node and pnpm; the rest of the file is the app's.

Which of these an app takes follows the contract's own rule: the stack ([Expo or
bare React Native](#expo-or-bare-react-native), or `--native-stack`) and the
profiles its workflows call, `checks` and `unit` when it calls none yet. A
bare app takes the linters, commit, hook and unused-code tools and their
configuration, and keeps its own TypeScript version, Jest and Metro.

```sh
pnpm exec sync-tooling                # apply and install
pnpm exec sync-tooling --check        # change nothing; exit 1 on any difference, 0 in sync
pnpm exec sync-tooling --no-install   # write the files, install nothing
pnpm exec sync-tooling --ref REF      # pin this package at that tag, branch or commit of shared-workflows, re-pinning it (default: the workflows' pin, else v0)
pnpm exec sync-tooling --from DIR     # take it from a local shared-workflows clone, no GitHub (below)
```

#### Trying an unreleased app-tooling locally

`--from DIR` is for an app that tries an app-tooling that is not released or
not pushed, with no GitHub access at all. `DIR` is a clone or worktree of
shared-workflows; `sync-tooling` checks that
`DIR/packages/app-tooling/package.json` names `@blinkbitcoin/app-tooling`, runs
no `git ls-remote` and fetches nothing, and writes the dependency as
`link:<absolute DIR>/packages/app-tooling` (absolute, so it means the same
wherever pnpm runs). Everything else it writes is unchanged. `--from` and
`--ref` together, a `DIR` with no such package, and an option given no value
(`--from --check` is no path) exit 2.

```sh
pnpm dlx --package="git+file://<clone>#<commit>&path:/packages/app-tooling" sync-tooling --from <clone>
```

`<commit>` is a commit of that clone (`git rev-parse HEAD`); the first
`sync-tooling` is the one at that commit, and it then links the clone's working
tree, so edits there reach the app at its next `pnpm install`. A second run
with the same `--from` changes nothing.

A link installs on one machine only, so it cannot be merged: `doctor` fails on
it (fix: run `sync-tooling` without `--from` to pin a shared-workflows
commit), the contract check's `one-pin` row fails on it in CI with the same
fix, and the run's next steps say so. A run without `--from` replaces the link
with a pin, chosen as for an app that lacks the package (the workflows' commit,
`--ref`, or `v0`), and says it did.

After `--no-install`, run `pnpm install` before any `pnpm exec`: pnpm 12
installs on its own at the first `pnpm exec`, all of it, without saying so.
The run lists it as a next step when Expo packages are still to add.

`pnpm exec doctor` reports the same findings after its machine checks, each a
`FAIL` with the command that fixes it: the `sync-tooling` run that applies it,
or "by hand" for a step `sync-tooling` leaves to you. So the one command to run
when something is off says what is out of sync and why. It checks only the
toolchain the app builds with: no Xcode, CocoaPods, Java, adb or
`ANDROID_HOME` in a repository with no iOS or Android build, and a `skip` line
naming why for each tool it leaves out.

#### The steps it leaves to you

Some changes are a program or a choice, so `sync-tooling` lists them among
its numbered next steps and still exits 0: the sync is applied, and its last
line says `sync-tooling: done: N steps left`. It exits 1 only on a failure
(an install, a git lookup, an app it cannot read), and 2 on a bad argument.
`--check` and `doctor` fail on these steps until they are made, and
`fix-tooling-pin` (which moves the pin, installs and runs `sync-tooling`, and
opens no pull request itself) exits 1 on them the same way. CI fails on them
in different jobs, not all in the Contract job: the first step below holds back
`expo-build-properties`, which a Contract row requires; the `tsconfig.json`
steps fail the Code job's Types step once `check:types` is the shared command,
which runs TypeScript 7 (an app's own `check:types` keeps the TypeScript it
installs); and the last fails the Contract job's `macos-runner` row. An app
taking the release that brought the platform versions, TypeScript 7 and
Xcode 27 makes four:

1. Export `app.config.ts` through `withPlatformVersions`
   ([Platform versions](#platform-versions)):

   ```ts
   // before
   export default ({ config }: ConfigContext): ExpoConfig => ({ ...config, name: 'App', slug: 'app' });
   // after
   import { withPlatformVersions } from '@blinkbitcoin/app-tooling/expo/platform-versions';
   export default ({ config }: ConfigContext): ExpoConfig => withPlatformVersions({ ...config, name: 'App', slug: 'app' });
   ```

2. Delete `baseUrl` from `tsconfig.json`, which TypeScript 7 removed:

   ```jsonc
   // before
   "compilerOptions": { "baseUrl": ".", "paths": { "@/*": ["src/*"] } }
   // after
   "compilerOptions": { "paths": { "@/*": ["./src/*"] } }
   ```

3. Start every `paths` target with `./`, as in the line above: `"src/*"` becomes
   `"./src/*"`.

4. Move each caller that passes `macos-runner` with an older GitHub-hosted
   image, as the value or as its expression's fallback, to the pinned one
   ([The macOS runner](#the-macos-runner)):

   ```yaml
   # before
   macos-runner: ${{ vars.WORKFLOWS_MACOS_RUNNER || 'macos-26' }}
   # after
   macos-runner: ${{ vars.WORKFLOWS_MACOS_RUNNER || 'xcode-27' }}
   ```

Until the first is done, `sync-tooling` adds `expo-build-properties` with
`pnpm add` at the version the app's Expo SDK bundles, instead of `expo install`,
which would try to write the plugin into a dynamic `app.config.ts` and fail.
Once the configuration applies the preset, `expo install` is back.

#### Trust exclusions

This applies only to an app still on Expo SDK 57; the template's adoption moves
it to SDK 58, which is past it. An app on SDK 57 with
`trustPolicy: no-downgrade` in `pnpm-workspace.yaml` may see the install
refused: `sync-tooling: pnpm refused expo-build-properties@57.0.24 as a
trust downgrade`. Expo publishes SDK-57 backports (`expo-build-properties`
57.0.23 and later, `@expo/schema-utils` 57.0.3) without provenance after its
58 line gained it, and pnpm compares trust by publish date across majors, so
the backport reads as a downgrade. Nothing about the release itself is
suspect. Whether to take it is the app's call: add each refused release,
name@version, to `trustPolicyExclude` with the reason beside it, then run
`sync-tooling` again.

```yaml
trustPolicyExclude:
  # Expo's SDK-57 backport, published without provenance after the 58 line
  # gained it; pnpm compares publish dates across majors.
  - 'expo-build-properties@57.0.24'
  - '@expo/schema-utils@57.0.3'
```

#### The files it creates

Each is in `packages/app-tooling/sync/files/`, and `sync-files.test.mts` holds
it to the preset it extends and to the contract's ignore rows. For both stacks:

```json
{
  "$schema": "https://biomejs.dev/schemas/2.6.12/schema.json",
  "extends": ["@blinkbitcoin/app-tooling/presets/biome"],
  "files": { "includes": ["!**/.workflows"] }
}
```

```toml
# Spelling. The checkouts below are not this app's text: shared-workflows in
# CI, and the worktrees Claude Code makes. Nor is a committed Xcode project
# (a bare app's), whose generated identifiers read as misspellings. Add this
# app's own words under [default.extend-words].
[files]
extend-exclude = [".workflows/", ".claude/worktrees/", "*.pbxproj"]
```

```json
{
  "$schema": "https://unpkg.com/knip@6/schema.json",
  "ignore": [".workflows/**", ".claude/worktrees/**"]
}
```

```js
// Conventional Commits, from the shared preset. Pull request titles are linted
// with the same configuration, since a squash merge takes the title as the
// message. Give this app a closed list of scopes as rules['scope-enum'].
export default {
  extends: ['@blinkbitcoin/app-tooling/presets/commitlint'],
};
```

`.editorconfig` (created once if missing, then owned by the app):

```ini
# EditorConfig helps maintain consistent coding styles across editors and IDEs.
# https://editorconfig.org
# Keep defaults aligned with biome.json (useEditorconfig: true).
root = true

[*]
charset = utf-8
end_of_line = lf
indent_style = space
indent_size = 2
max_line_length = 100
insert_final_newline = true
trim_trailing_whitespace = true

[*.md]
trim_trailing_whitespace = false

[{Makefile,*.mk}]
indent_style = tab

[*.{kt,kts,java,gradle,swift,m,mm,h}]
indent_size = 4

[*.{pbxproj,xcscheme}]
indent_style = tab

[*.bat]
end_of_line = crlf
```

`.gitattributes`:

```gitattributes
*.pbxproj -text
*.bat text eol=crlf
```

`.git-blame-ignore-revs`:

```text
# Formatting-only commits, skipped by `git blame`
# (`git config blame.ignoreRevsFile .git-blame-ignore-revs`; GitHub reads this file automatically).
```

`lefthook.yml` is the template's own, shown under [lefthook](#lefthook).

The Makefile, followed by the block of the gates CI runs:

```make
# This app's make targets. The shared ones come from the include, and
# `make help` lists them all. The block below is written by sync-tooling; add
# this app's own targets after it.
include node_modules/@blinkbitcoin/app-tooling/sync/app.mk
```

An Expo app:

```ts
// The React, React Compiler and Expo rules, from the shared preset. Biome
// lints the rest. Pass this app's own ignores, generated code say, as
// createOxlintConfig({ ignores: [...] }).
import { createOxlintConfig } from '@blinkbitcoin/app-tooling/presets/oxlint';
import { defineConfig } from 'oxlint';

export default defineConfig(createOxlintConfig());
```

```json
{
  "extends": ["expo/tsconfig.base", "@blinkbitcoin/app-tooling/presets/tsconfig.base.json"],
  "include": ["**/*.ts", "**/*.tsx", ".expo/types/**/*.ts", "expo-env.d.ts"],
  "exclude": ["node_modules", "ios", "android", "dist", ".workflows", ".claude/worktrees"]
}
```

```ts
import { createJestConfig } from '@blinkbitcoin/app-tooling/expo/jest';

// Everything generic - the projects, the ignored directories, the transforms,
// the console guard, the Expo stand-ins and the 100% thresholds - is the
// preset's. Add this app's setup files, module mapping and coverage exceptions,
// each exception with its reason.
export default createJestConfig();
```

A bare app:

```ts
// The React and React Compiler rules, from the shared preset, without Expo's.
// Biome lints the rest. Pass this app's own ignores, generated code say, as
// createOxlintConfig({ stack: 'bare', ignores: [...] }).
import { createOxlintConfig } from '@blinkbitcoin/app-tooling/presets/oxlint';
import { defineConfig } from 'oxlint';

export default defineConfig(createOxlintConfig({ stack: 'bare' }));
```

```json
{
  "extends": [
    "@react-native/typescript-config",
    "@blinkbitcoin/app-tooling/presets/tsconfig.base.json"
  ],
  "exclude": ["node_modules", "ios", "android", ".workflows", ".claude/worktrees"]
}
```

### What stays app-specific

The contract and `sync-tooling` intentionally leave the following root files to
each consumer repository — `check-contract` does not require them and
`sync-tooling` never overwrites an existing file:

- **App runtime and bundler specifics:** entry points (`index.tsx`),
  `babel.config.*`, `react-native.config.*`, `firebase.json`, `.svgrrc`, and
  app-specific Metro resolvers or plugins (beyond `.workflows/` and
  `.claude/worktrees/` blocking in `metro.config.*`).
- **App codegen and i18n:** `codegen.yml`, `.typesafe-i18n.json`, and committed
  GraphQL schemas.
- **App Jest helpers:** `jest.setup.*`, `jest.setup-after-env.*`, and custom
  Jest environments.
- **Local dev, Nix, and environment files:** `flake.nix`, `flake.lock`
  (inspected by `check-dependency-age` only when present), `.envrc`,
  `.env.local*`, `.ruby-version`, and `.editorconfig` (created once by
  `sync-tooling` if missing, then owned by the app).
- **Repo-specific secret fingerprints and documentation:** `.gitleaksignore`
  (per-repository git history fingerprints), `AGENTS.md`, `README.md`,
  `CONTRIBUTING.md`, and `LICENSE`.

## The app suites

The contract check asks whether what the workflows need is there. The app
suites ask whether it works: tests that live in `@blinkbitcoin/app-tooling`,
read your app's own files, and run this family's code against them. They
replace the copies an app made from the template used to carry, which nothing
compared with each other or with the code they tested.

Wire them up with a `"test:app": "test-app"` package script and
`app-suites: true` in your `check.yml` call.

`pnpm exec test-app --list` prints what would run and why each other suite
would not: a suite runs when it is for your app's native stack and the files it
needs are there. To turn one off, give the reason in `app-tooling.json`; it is
printed on every run:

```json
{ "appSuites": { "skip": { "fingerprint": "OTA is not used by this app" } } }
```

The suites move with the pin, like the workflows, so a Dependabot pull request
that changes one runs it against your app before it merges. The list of suites
and what each proves is in the
[package README](../packages/app-tooling/README.md#test-app).

## When something is missing

Two shapes of failure, and which one you get is deliberate.

**The contract check** above reports everything at once, before any gate runs.
That is the one to read first.

**A gate that fails on its own** carries the fix with it. Where the cause is
something your repository does not provide, the annotation has three lines:

```
::error::consumer package.json has no "check:docs" script, and no check:docs binary in node_modules/.bin
Fix: add a "check:docs" script, or switch the gate that calls it off in your caller - run
check-contract for which input that is, and for everything else this repository is missing
Contract: .../docs/consumer-guide.md#script-contract
```

Four places used to fail without any of that, and no longer do:

| Was | Now |
| --- | --- |
| No mise config: `jdx/mise-action` installs nothing and succeeds, so the first symptom was `missing command: pnpm` two steps later | The `setup` action checks for a mise config, a `package.json` and a `pnpm-lock.yaml` **before** mise-action, and names whichever is absent |
| A lockfile out of date with `package.json`: pnpm's own `ERR_PNPM_OUTDATED_LOCKFILE`, which names nothing about this family | The same error, wrapped with what to run and why CI installs frozen |
| A `pnpm-lock.yaml` this family cannot read (anything but v9 at the repository root): `native-hash.sh` hashed **nothing** and produced a cache key that no longer tracked dependency versions — silently | Fatal, naming the shape it expected. A native dependency bump restoring a stale build is not a failure anyone would notice |
| `.github/codeql/codeql-config.yml` absent: `codeql-action/init` failed on a path it could not read | The family's defaults are the configuration; your file, when there is one, is merged over them. `init` always reads a file that exists |

**Lane inputs are checked at the start of the job, not inside the lane.** All
five of `APP_VERSION`, `APP_BUILD_NUMBER`, `IOS_BUNDLE_ID`, `IOS_SCHEME` and
`ANDROID_PACKAGE` are `required: true` inputs, and that is weaker than it reads:
a caller passes them as `${{ vars.IOS_BUNDLE_ID }}`, an unset repository
variable interpolates to the empty string, and an empty string satisfies
`required`. The only thing that rejected an empty value was your own Fastfile's
`before_all` — which a repository adopting these workflows may not have at all,
and which on the iOS lane only runs after prebuild and pod install, on a runner
billing at ten times the Linux rate. `build-ios.yml`,
`build-android.yml` and `publish-store.yml` now assert all five before anything
is installed or built, naming the repository variable to set.

**The `build-info` artifact is fetched before anything is installed.** A wrong
or missing `build-info-artifact` used to fail only after Setup, prebuild and
(on iOS) pod install had run. `build-ios.yml` and `build-android.yml` now
download it right after publishing the release output directories, before
Setup, so a wrong name fails in seconds. For the same reason
`build-android.yml` installs bundletool before prebuild, so a wrong
`bundletool-version` or `bundletool-sha256` fails before prebuild is paid for.

## Consumer `ci.yml`

```yaml
name: CI
on:
  push:
    branches: [main]
    # No paths-ignore: it would be a second, narrower docs rule that already
    # disagrees with the classifier's (it misses LICENSE and the issue/PR
    # templates). check.yml's `changes` job is the single source - it
    # classifies pushes too, so a docs-only merge still skips unit and e2e.
  pull_request:
    types: [opened, synchronize, reopened, labeled]
  workflow_dispatch:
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
    # `!= 'false'`: an output that never arrived runs the suite. A docs-only
    # change is `false` here too.
    if: ${{ needs.checks.outputs.unit-changed != 'false' }}
    uses: blinkbitcoin/shared-workflows/.github/workflows/test-unit.yml@3ec826bdaf20eaed38774915bd9924ca447c9538 # v0.34.0
  e2e:
    name: E2E
    # `unit` as well as `checks`: a failed unit run then never reaches E2E. A
    # *skipped* one must not stop it - a change to Maestro flows alone skips
    # unit and still has to run here - hence `!cancelled()` and the explicit
    # result check, in place of the implicit success() that `needs` adds.
    needs: [checks, unit]
    if: >-
      !cancelled() &&
      needs.checks.result == 'success' &&
      contains(fromJSON('["success", "skipped"]'), needs.unit.result) &&
      needs.checks.outputs.e2e-changed != 'false'
    uses: blinkbitcoin/shared-workflows/.github/workflows/test-e2e.yml@3ec826bdaf20eaed38774915bd9924ca447c9538 # v0.34.0
    with:
      # iOS is opt-in because macOS bills at 10x on a private repo. On a
      # public repo standard runners are free, macOS included, so set the repo
      # variable E2E_IOS=true and take the coverage on every push to main. A
      # PR runs iOS only with the `e2e:ios` label (the `labeled` trigger above
      # is what makes the label alone start a run), so it waits for Android
      # alone, a third of the wall-clock. See docs/runners.md.
      ios: ${{ (github.event_name != 'pull_request' && vars.E2E_IOS == 'true') || contains(github.event.pull_request.labels.*.name, 'e2e:ios') }}
      macos-runner: ${{ vars.WORKFLOWS_MACOS_RUNNER || 'xcode-27' }}
      linux-runner: ${{ vars.WORKFLOWS_LINUX_RUNNER || 'ubuntu-latest' }}
      dev-client: true
      e2e-setup-script: scripts/e2e/ci-mock-api-up.sh
      e2e-teardown-script: scripts/e2e/ci-mock-api-down.sh
  badges:
    name: Badges
    needs: [checks, unit, e2e]
    # always(), so a red Unit still gets a red badge. A cancelled upstream job
    # says nothing about the branch, and a docs-only change never ran the jobs
    # the badges describe - in both cases the published badges stay as they are.
    # publish-badges.yml itself also skips release events and fork PRs (no push token).
    if: >-
      always() &&
      needs.checks.result != 'cancelled' &&
      needs.unit.result != 'cancelled' &&
      needs.e2e.result != 'cancelled' &&
      needs.checks.outputs.docs-only != 'true'
    permissions:
      contents: write # publish-badges.sh pushes the gh-pages branch
    uses: blinkbitcoin/shared-workflows/.github/workflows/publish-badges.yml@3ec826bdaf20eaed38774915bd9924ca447c9538 # v0.34.0
    with:
      unit-result: ${{ needs.unit.result }}
      e2e-result: ${{ needs.e2e.result }}
      docs-only: ${{ needs.checks.outputs.docs-only }}
```

Notes:

- **No push+pull_request double trigger.** `push` is scoped to `branches:
  [main]` only — a PR from a branch in the same repo would otherwise fire
  both `push` (on every commit) and `pull_request` (on open/sync), running
  the whole suite twice for the same commit. Fork PRs only ever fire
  `pull_request`, so this asymmetry is intentional, not a gap.
- `pull_request: types: [opened, synchronize, reopened, labeled]` — `labeled`
  is there so adding the `e2e:ios` label to an already-open PR triggers a new
  run that picks it up (a label change is not `synchronize`).
- `concurrency` is the **caller's** job, not this repo's — none of the
  workflows `ci.yml` calls sets it (a called workflow's `concurrency` would fight
  the caller's; only `publish-ota.yml` and `publish-internal.yml` queue jobs of
  their own). Cancel in-flight runs on every branch except `main` (a `main`
  push after a merge should never be cancelled by the next one).
- `unit-changed` and `e2e-changed` (from `check.yml`'s `changes` job) let
  `unit` and `e2e` skip a change that cannot affect them: a Maestro flow edit
  skips `unit`, a unit test edit skips `e2e`, a docs-only diff skips both. See
  [the suite classes](#the-suite-classes) for what each one ignores. Gate on
  `!= 'false'`, never `== 'true'`, so an output that never arrived runs the
  suite. `docs-only` is still there; wire it into any other downstream job you
  add. A skipped job counts as passing for required checks, unlike a workflow
  that never ran — which is exactly why the classifier, not the trigger, does
  the skipping.
- **`e2e` must survive a skipped `unit`.** `needs: [checks, unit]` adds an
  implicit `success()`, and a skipped `unit` is not a success — so a flows-only
  change would skip `e2e` too, the one suite it can affect. Hence `!cancelled()`
  and the explicit `needs.unit.result` check: a failed `unit` still keeps a red
  run out of E2E, a skipped one does not.
- **No `paths-ignore` on `push`.** It used to be there, back when the
  classifier only ever saw `pull_request.base.sha` and so classified nothing on
  a push. `check.yml` now derives its base from `github.event.before` on a
  push, so one rule covers both events: a PR and the merge that follows it get
  the same answer. A `paths-ignore` list would be a second, narrower docs rule
  living next to it, and it already disagreed — it misses `LICENSE` and the
  issue/PR templates, both of which the classifier counts as docs. Two rules
  that disagree is worse than one rule, so the trigger fires on every push to
  `main` and the `changes` job decides. Widen the docs definition with
  `docs-patterns`, never with a second list. `test/consumer-contract.bats` holds
  your `ci.yml`'s trigger block to the fixture's, so a `paths-ignore` cannot
  come back unnoticed.
- **The `badges` job is the one that writes.** It runs under `always()` so a
  red Unit still gets a red badge, and it is the only job here that needs
  `contents: write` (granted on the job, not at the top of the file). What it
  publishes, what it skips and the GitHub Pages constraint that goes with it
  are in [`publish-badges.yml`](#publish-badgesyml).
- **What a docs-only change still costs.** Only `unit`, `e2e` and `badges` skip.
  `check.yml`'s own gate jobs have no `docs-only` gate, so a documentation
  push to `main` still runs the type check, lint, format, unused-code check and
  spell (the `code` job), `check:docs` (the `docs` job) and the audit (the
  `dependencies` job) — which is the point: those are the checks a documentation change
  can break (a typo, a reflowed table, a dead link in a doc knip tracks, a
  diagram that stopped parsing). Before this
  trigger lost its `paths-ignore` the workflow did not run at all on such a
  push, so it also never caught them.

## `build-web.yml`, `pr-closed.yml`, `pr-title.yml` callers

```yaml
# .github/workflows/ci-web.yml — only add this if the app has a web target
name: CI / Web
on:
  pull_request:
    types: [opened, synchronize, reopened]
permissions:
  contents: read
concurrency:
  group: ci-web-${{ github.ref }}
  cancel-in-progress: true
jobs:
  web:
    name: Export
    uses: blinkbitcoin/shared-workflows/.github/workflows/build-web.yml@3ec826bdaf20eaed38774915bd9924ca447c9538 # v0.34.0
    permissions:
      contents: read
      # The called workflow's `deploy` job asks for these even when it is
      # skipped; a called job can only narrow the caller's token, never widen
      # it, so they are granted here. cd-web.yml is what deploys.
      pages: write
      id-token: write
    with:
      # A dev build: a fast smoke of the export on every pull request.
      build-arguments: --dev
```

```yaml
# .github/workflows/cd-web.yml — with ci-web.yml: deploys a release to GitHub Pages; add it to dispatch-on-release
name: CD / Web
on:
  release:
    types: [published]
  workflow_dispatch:
permissions:
  contents: read
concurrency:
  group: cd-web-${{ github.ref }}
  cancel-in-progress: false
jobs:
  web:
    name: Deploy
    uses: blinkbitcoin/shared-workflows/.github/workflows/build-web.yml@3ec826bdaf20eaed38774915bd9924ca447c9538 # v0.34.0
    permissions:
      contents: read
      # The called workflow's `deploy` job needs these; a called job can only
      # narrow the caller's token, never widen it, so they are granted here.
      pages: write
      id-token: write
    with:
      # The production bundle of a published release, deployed to Pages.
      deploy: true
```

Notes on the `build-web.yml` callers:

- **Two files, one per stage.** `ci-web.yml` exports a dev build on every
  pull request and never deploys; `cd-web.yml` exports the production bundle
  and deploys it. Each passes a constant, so no expression decides which
  bundle reaches Pages.
- **The deploy starts at the release.** A release cut by release-please is
  created with `GITHUB_TOKEN`, which starts no workflow, so `cd-web.yml` takes
  `workflow_dispatch` too: name it in `pr-release.yml`'s `dispatch-on-release`
  and it runs at the new tag. `release: published` covers a release a person
  publishes.
- **`permissions` on the job, not just the workflow.** A called workflow's
  jobs can only narrow the caller's token, never widen it, so `pages: write`
  and `id-token: write` (needed by `build-web.yml`'s `deploy` job) must be granted
  on the calling job. `contents: read` is repeated there because naming
  `permissions:` at all resets the unnamed scopes to `none`.

```yaml
# .github/workflows/pr-closed.yml
name: PR / Closed
on:
  pull_request:
    types: [closed]
permissions:
  contents: write # required: pr-closed.yml's badges-cleanup job pushes the gh-pages branch
  actions: write # required: pr-closed.yml's cancel job needs this to cancel runs
jobs:
  pr-closed:
    name: Cleanup
    uses: blinkbitcoin/shared-workflows/.github/workflows/pr-closed.yml@3ec826bdaf20eaed38774915bd9924ca447c9538 # v0.34.0
```

```yaml
# .github/workflows/pr-title.yml
name: PR / Title
on:
  pull_request:
    types: [edited]
permissions:
  contents: read
jobs:
  pr-title:
    name: Title
    # `edited` also fires for a body-only edit; only re-lint when the title
    # itself changed (`opened`/`synchronize` are already covered by ci.yml's
    # check.yml `commits` toggle, which lints the same PR title).
    if: github.event.changes.title != null
    uses: blinkbitcoin/shared-workflows/.github/workflows/pr-title.yml@3ec826bdaf20eaed38774915bd9924ca447c9538 # v0.34.0
```

`pr-closed.yml` is the one workflow in this family with no `inputs:` at all
(`on.workflow_call: {}`). Its `cancel` job only calls the GitHub API with data
from the `github` context and checks nothing out; its `badges-cleanup` job does
check the consumer out, because the gh-pages push goes through that checkout's
`origin` — which is what `contents: write` above is for.

## Secrets policy

Every workflow in this family that checks out a consumer accepts one optional
secret, `consumer-token` (declared as `secrets: consumer-token: required:
false`), and passes it to the consumer's `actions/checkout` step as `token: ${{
secrets.consumer-token || github.token }}`. For a **public** consumer
repository this is never needed — the default `github.token` has read access
and every example above omits `secrets:` entirely. It exists for
`self-smoke.yml`, whose targets default to the public
`blinkbitcoin/react-native-mobile-template` and
`blinkbitcoin/react-native-mobile-template-bare` but could point at a private
repository: in that case, add a repo secret (e.g. `SMOKE_TOKEN`, a PAT with
read access to the target repo) and pass it through:

```yaml
jobs:
  checks:
    uses: ./.github/workflows/check.yml
    secrets:
      consumer-token: ${{ secrets.SMOKE_TOKEN }}
    with:
      repository: your-org/private-app
```

The token is also what a partial clone fetches with later. The `Changes` jobs
(`check.yml`, `check-code-scanning.yml`, `build-web.yml`) and `check-security.yml`'s
`Review` check out every commit and tree but no older file content (`filter:
blob:none`). The classifiers never read any; the review's diff fetches the
base's copy of each changed file, through the credentials the checkout left in
place. So those checkouts keep `persist-credentials` at its default, and a
token that can read the repository for the checkout can read it for that fetch.

`secrets: inherit` is never used anywhere in this family (Part B's release
workflows follow the same rule for their own, larger secret sets) — every
secret a reusable workflow needs is declared and passed explicitly.

Two separate channels carry configuration into a release job, and they are
not interchangeable:

```mermaid
flowchart LR
  secrets["secrets:"]
  input["environment-variables input"]
  buildenv["build-env.sh<br/>(the build, E2E and security workflows)"]
  envjson["env-json.sh<br/>(publish-store.yml)"]
  validate["packages/app-tooling/src/lib/env-validate.mts"]
  refused(["step fails, nothing published"])
  laneenv["the job's environment"]
  files["files at mode 600<br/>under the runner's temp directory"]
  secrets -->|"masked by GitHub, never printed"| laneenv
  secrets -->|"base64 or raw, through decode-secrets.sh"| files
  files -->|"only the path, as ..._PATH"| laneenv
  input --> buildenv
  input --> envjson
  buildenv --> validate
  envjson --> validate
  validate -->|"credential-shaped or reserved name"| refused
  validate -->|"accepted, written to GITHUB_ENV and visible in the run log"| laneenv
```

`environment-variables` is a workflow input: GitHub neither masks nor hides
it, so its values are readable by anyone who can read the run. The build,
E2E and security workflows publish it with `scripts/lib/build-env.sh`,
`publish-store.yml` with `scripts/release/env-json.sh` (the pipelines only
pass it on to those), and both run the same validator. The
validator refuses any name whose last underscore-separated word is `KEY`,
`TOKEN`, `PASSWORD`, `PASSPHRASE`, `SECRET`, `CREDENTIAL` or `CREDENTIALS` —
the boundary is `^` or `_`, so `API_KEY` is refused and `MONKEY` is not — plus
four known credential names the
suffix rule alone would miss — `PLAY_SERVICE_ACCOUNT_JSON`,
`ASC_KEY_P8_BASE64`, `ANDROID_UPLOAD_KEYSTORE_BASE64` and
`MATCH_GIT_BASIC_AUTHORIZATION` — and it refuses the names the family and the
runner own (`WORKFLOWS_`, `GITHUB_`, `RUNNER_`, `ACTIONS_`, `LD_`, `DYLD_`,
`PATH`, `HOME`, `NODE_OPTIONS`). A refusal fails the step with the offending
key named, rather than publishing it.

## Configuring a feature

Configuration in this family has landed on one shape, worked out first for
security scanning and now the pattern every feature with more than an on/off
switch follows: the package's settings resolver
(`packages/app-tooling/src/lib/security-settings.mts`) and its reference
`security-settings.json` (every key at its default, with a `$comment` beside
each option) are the reference implementation, not a one-off.

### The four rules

1. **One settings file per feature, in the consumer repository.** For security
   scanning that is `security-settings.json` at the consumer root. It holds
   every tunable the feature has — what is on, thresholds, allowlists,
   excludes — and it is committed. Lowering a bar is then a diff, in the
   repository that lowered it, that a reviewer can see and a `git blame` can
   find later. A setting that instead lived only in a repository variable
   would change with no PR, no diff and no reviewer.
2. **Environment variables override it, key for key.** `SECURITY_CODE=false`
   beats `jobs.code.enabled` in `security-settings.json`. The same name works
   two ways with no translation: exported on a laptop before `make
   check-security`, or set as a repository variable read into the job's
   environment in CI. Nobody maintains a second mapping from "the CI knob"
   to "the file key" — they are the same word.
3. **An invalid value fails the run.** Never "reads as off." A value that is
   not one of the settings a scanner actually understands has to stop the
   run and name the offending value, because the alternative — silently
   dropping the check the value was supposed to configure — is worse than
   any finding the check would have reported. `SECURITY_FAIL_ON=deterministc`
   (one dropped letter) must fail loudly, naming `deterministc` as not a
   known engine class, rather than resolving to an empty `failOn` that blocks
   nothing while the run reports success. This rule earned its place during
   the security work rather than being designed in advance: an unrecognised
   severity, an unknown job name and an invalid `failOn` each independently
   turned out to silently disable blocking the first time they were tried,
   and each needed its own fix before the resolver actually failed closed.
   An **empty** `failOn` is not the same failure — `SECURITY_FAIL_ON=` or
   `"failOn": []` is a deliberate choice (advisory-only), so it is accepted,
   but the summary says so explicitly rather than letting the run read as an
   ordinary pass.
4. **Workflow inputs stay booleans.** An input may switch a whole layer on
   or off for a caller; it may never carry a threshold, a list or a
   free-form value. Numbers, allowlists and excludes live in the consumer's
   settings file, where they are versioned next to the code they cover, not in
   a `with:` block in a caller's workflow file.

### When a feature needs a settings file

A single on/off switch does not need one — a plain `type: boolean` workflow
input (rule 4) covers it, the same as `docs` or `commits` in
`check.yml` above. The line is what the feature has to tune beyond "on
or off": the moment a feature grows a threshold (`severity`), an allowlist or
excludes, or independent per-part switches (`jobs.dependencies`, `jobs.code`, ...),
those settings need a home that is diffable and reviewable in the consumer,
which a workflow input — read once per run, with no history of its own — is
not. Security scanning needed all three from the start, which is why it has
`security-settings.json`; a feature that only ever needs "is this on" does not
need one, and adding a settings file for it would be a file nobody reads that
duplicates a boolean already sitting in a caller.

### Naming

A feature is `<feature>`; its settings file is `<feature>-settings.json` at the
consumer's root; its environment twins are `FEATURE_*`, one name per key in
the file (`SECURITY_ENABLED` for `enabled`, `SECURITY_SEVERITY` for
`severity`, `SECURITY_FAIL_ON` for `failOn`, `SECURITY_<JOB>` for each
`jobs.<name>.enabled`). Where the family also exposes an on/off switch as a
workflow input for that feature, it carries the same name once more, in
kebab-case (`security-enabled`, not a different word for the same on/off
decision). One concept, one name, spelled three ways by three different
syntaxes — `enabled` / `SECURITY_ENABLED` / `security-enabled` — never three
concepts that happen to look related.

### The resolver lives in the package

The settings reader - take a schema of defaults, resolve file then
environment then default, validate every value - ships in
`@blinkbitcoin/app-tooling` as `dist/lib/security-settings.mjs`, and
`check-security.yml`'s Settings job runs it from the workflows checkout.
A consumer keeps only its `security-settings.json`; the package reaches it as
the git dependency at the workflows pin (see
[One commit everywhere](#one-commit-everywhere)), so no registry entry or
token is needed. A copy of the resolver or the scanners in the consumer is
run by nothing and drifts, and the contract's `no-copy.security` row fails
on one. A second feature that wants the same behaviour imports the package's
resolver rather than copying it.

## Inputs, outputs and secrets per workflow

Every table below is read from the workflow's own `on.workflow_call` block —
`working-directory`, `linux-runner`, `macos-runner` and `native-cache-version`
are carried by every workflow that takes inputs at all (present even when
unused, "carried for input-set consistency across the family," so they share
one mental model). The exception is `pr-closed.yml`, which declares
`workflow_call: {}` and takes nothing.

### `check.yml`

| Input | Default | Meaning |
| --- | --- | --- |
| `repository` | `''` (caller's own) | Consumer repository to check out. The build tag, the green gate and `build-info.json` use the commit checked out here, not the caller's `github.sha` |
| `ref` | `''` (let checkout resolve it) | Consumer ref (PR merge ref, branch, tag). The build tag, the green gate and `build-info.json` use the commit it checks out |
| `working-directory` | `.` | Consumer directory relative to `GITHUB_WORKSPACE` |
| `linux-runner` | `ubuntu-latest` | Runner for every job in this workflow |
| `macos-runner` | `xcode-27` | Unused here |
| `native-cache-version` | `v1` | Unused here |
| `native-stack` | `''` (detect) | The app's native stack: `expo`, or `bare` for React Native with committed `ios/` and `android/`. Empty detects it — see [Expo or bare React Native](#expo-or-bare-react-native). Decides which contract rows apply and whether `expo-health` runs |
| `types` | `true` | Run `check:types` |
| `lint` | `true` | Run `check:lint` |
| `format` | `true` | Run `check:format` |
| `unused` | `true` | Run `check:unused` |
| `spell` | `true` | Run `check:spell` |
| `docs` | `true` | Run `check:docs` with `EVENT_NAME`, `BASE_REF` and `PR_AUTHOR` in the environment — the consumer's docs gate (freshness heuristic, command table, table widths, diagram parsing). `PR_AUTHOR` is what lets the consumer exempt a bot's dependency bump from a "docs not updated" warning |
| `generated` | `false` | Run the consumer's `check:generated`, or, when it ships none, `gen:i18n` and `gen:graphql` (whichever it has) + an assertion that they changed nothing under the paths below, compared with the tree just before they ran. The `Generated` job is skipped outright while this is off |
| `i18n-paths` | `''` (`src/i18n/locales`) | Space-separated pathspecs `gen:i18n` writes, which the `generated` fallback asserts the generator left unchanged. Empty keeps the default. Unused when the consumer ships `check:generated` |
| `graphql-paths` | `''` (`src/graphql/generated`) | Space-separated pathspecs `gen:graphql` writes, as `i18n-paths` (a bare app's codegen may write `app/graphql/generated.ts`) |
| `expo-health` | `true` | Run the consumer's `check:expo-health`, or `scripts/checks/expo-health.sh` when it ships none: `expo install --check` as a warning, then `expo-doctor` with its version check off. **Expo stack only**: on a bare app the step passes with a notice naming the stack, so the default needs no change |
| `audit` | `true` | Run the consumer's `check:audit`, or `pnpm audit --prod` at `audit-level` when it ships none |
| `audit-level` | `high` | Minimum severity that fails the audit |
| `audit-soft-on-pr` | `true` | Make a failing audit advisory on a `pull_request` (`continue-on-error`). It stays blocking on `push`, `release` and `workflow_dispatch`. Set `false` to block PRs too |
| `commits` | `true` | Lint the PR title (skipped for `dependabot[bot]`) |
| `commits-all` | `false` | Also lint every commit's message in the PR |
| `ci` | `true` | Run the consumer's `check:ci`, or, when it ships none, lint its `.github/workflows` (actionlint) and its `scripts/` (shellcheck), and audit its `.github` with zizmor, offline, at medium severity and up: template injection, broad permissions, App tokens with blanket scope, dangerous triggers. Without a `zizmor.yml` of its own the consumer gets this family's policy, which allows tag pins. Either way the policy file is passed with `--config` (`.github/zizmor.yml` first, then a root `zizmor.yml`), so a run from a worktree nested in another checkout cannot pick up that checkout's policy |
| `secrets` | `true` | Run the consumer's `check:secrets`, or scan its **new commits** with gitleaks when it ships none ([which ones](#which-commits-the-secret-scan-reads)). The Secrets job checks out with `fetch-depth: 0` for this. A `.gitleaks.toml` at the consumer's root is read either way |
| `licenses` | `true` | Run the consumer's `check:licenses` (the dependency license policy) |
| `app-suites` | `false` | Run the consumer's `test:app`: the [app suites](#the-app-suites), shared tests run against the app's own files. The `App suites` job is skipped outright while this is off |
| `prebuild` | `false` | Run the consumer's `check:prebuild`: prebuild both platforms into a temp dir and assert the config plugins produced what they should. **Minutes, not seconds** — enable it where the coverage earns the wall clock (on `main`, on a release, behind a label), not on every PR. The `Prebuild` job is skipped outright while this is off |
| `release` | `false` | Install Ruby (`ruby/setup-ruby@v1`, `bundler-cache: true`) and run the consumer's `check:release` script — the Fastfile/Gemfile and release configuration validation behind the template's `make check-release`. Off by default because a repo with no release setup has no such script. The `Release` job is skipped outright while this is off |
| `contract-only` | `false` | Run the contract check and **nothing else** — for a repository still being wired up, it answers "would these workflows work here?" in seconds instead of runner-minutes. A run under this flag gates nothing, so it says so: the job logs a warning and the summary names it. Not a setting to leave on |
| `contract` | `true` | Report every unmet requirement of this family in one place, before the gates that would each die on their own — see [The contract check](#the-contract-check). `false` makes the step a no-op; the job itself still runs, because every other job in this workflow `needs:` it |
| `docs-only-detection` | `true` | Classify the change — docs-only, and whether it can affect the unit and E2E suites — on a `pull_request` **and** on a `push`. `false` leaves every output empty, which a `!= 'false'` gate reads as "run" |
| `docs-patterns` | `''` | Extra `\|`-joined POSIX ERE alternatives **added to** the built-in docs pattern (`^docs/\|\.md$\|(^\|/)LICENSE$\|^\.github/ISSUE_TEMPLATE/\|^\.github/PULL_REQUEST_TEMPLATE`), not a replacement for it. A changed `*.prompt.md` (an LLM prompt a gate reads) is never docs, so it never makes a change docs-only |
| `unit-ignore-patterns` | `''` | Extra `\|`-joined POSIX ERE alternatives for paths the unit suite never reads, **added to** the built-in list behind `unit-changed` (see [the suite classes](#the-suite-classes)) |
| `e2e-ignore-patterns` | `''` | Extra `\|`-joined POSIX ERE alternatives for paths the native E2E suite never reads, **added to** the built-in list behind `e2e-changed` |

Jobs: `Changes`, `Contract`, `Code`, `Generated`, `Docs`, `Dependencies`,
`App suites`, `Prebuild`, `Release`, `CI`, `Secrets`, `Commits` — grouped by
**who acts on a failure**, not by what is cheapest to run. A red `Dependencies` means a
vulnerability, a license problem or an SDK drift and belongs to whoever owns
operations; a red `Code` is a lint error and belongs to the author. They used to
share one box called `code`, where a CVE and a formatting nit looked identical
until you opened the log.

Each job pays its own checkout and install, roughly 30-45s, and they run in
parallel — so this costs runner time rather than wall clock. The five gates
inside `Code` stay together on purpose: same person, same fix (`make
check`), seconds each.

Outputs: `docs-only` (`'true'` when every changed file matched the docs
patterns), `unit-changed` and `e2e-changed` (`'false'` when no changed file can
affect that suite). All three are empty when detection is disabled. Secrets:
`consumer-token` (optional).

The base of the diff is `github.event.pull_request.base.sha` on a
`pull_request` and `github.event.before` on a `push`, so a PR and the merge
that follows it are classified the same way — which is why a caller's `ci.yml`
needs no `paths-ignore`. `LICENSE` matches anywhere in the tree, not just at
the root, so a per-package copyright bump is docs too.

The list of changed paths comes from the commits' trees alone (`git diff
--no-renames --name-only`), so the `Changes` job checks out a partial clone:
every commit and tree, no file content beyond the checked-out tip (`filter:
blob:none`), however long the app's history. A rename is two changes, the path
it left and the path it took: moving `src/a.ts` to `docs/a.md` is not
docs-only.

The classifier **fails open**: when the range cannot be read at all — no base,
the all-zero base of a branch's first push, or a base made unreachable by a
force-push or a shallow clone — or a pattern does not compile, it emits
`docs-only=false` and every `*-changed=true`, and exits 0. The step stays green
and the full pipeline runs; an unreadable diff is never read as "nothing
relevant". A `*-patterns` input with an empty alternative (a stray leading,
trailing or doubled `|`) is the one hard failure: an empty alternative matches
every path, and would skip every job it gates.

#### Which commits the secret scan reads

Only new ones, so its time follows the change and not the length of the app's
history:

| The run | The commits scanned |
|---|---|
| A pull request | Every commit it adds to its base, on every run, so a later push never hides an earlier leak |
| A merge queue | Every commit the queued merge adds to its base |
| The default branch: a push, a dispatch | Every commit since the last one that scanned clean |
| Anything else: a push to another branch, a tag, `make check-secrets` on your machine | Every commit the default branch does not have. When there are none, the step says so and passes |

A key that a later commit deletes is still found, because each commit is read
and not only the result.

A leak that reaches the default branch stays red on every later push. To clear
it, replace the key first, since it is still in the history, then add the
fingerprint the scan prints to `.gitleaksignore`. The last clean commit is a
small [cache](cache-keys.md) entry; without one (the first run, or a branch
nobody pushed to for a week) the scan starts at the push's previous tip.

Two cases are scanned in full, with the reason in the
log: a default branch whose history was rewritten, so its previous tip is gone,
and a clone with no remote default branch to compare with.

Nothing rescans old commits by itself. Run `pnpm check:secrets --all` to read
every commit of every branch: when an app adopts these workflows, and after
a gitleaks update that recognises more kinds of secrets.

#### The suite classes

Each suite class is **ignore-based**: it is `'true'` unless *every* changed
path is on that suite's irrelevant list — the docs pattern, the built-in
entries below, and the matching `*-ignore-patterns` input. A path nobody listed —
a new directory, a new config file — therefore runs the suite. Getting a list
wrong costs a needless run, never a skipped regression.

| Class | Built-in irrelevant paths, besides docs | Widened by |
| --- | --- | --- |
| `unit-changed` | `.maestro/`, `e2e/`, `playwright.config.*`, `fastlane/`, `Gemfile`, `Gemfile.lock` | `check.yml`'s `unit-ignore-patterns` |
| `e2e-changed` | `__tests__/`, `__snapshots__/`, `*.test.{js,ts,jsx,tsx,mjs,cjs,…}`, `jest.config.*`, `e2e/web/`, `playwright.config.*`, `fastlane/` | `check.yml`'s `e2e-ignore-patterns` |
| `web-changed` | `.maestro/`, `__snapshots__/`, `jest.config.*`, `fastlane/`, `Gemfile`, `Gemfile.lock` | `build-web.yml`'s `web-ignore-patterns` |

Nothing under `.github/` is on any built-in list: a changed caller workflow can
change how every suite runs. Test files are irrelevant to native E2E but not to
the web build, because Playwright's default `testMatch` takes `*.test.*` as well
as `*.spec.*`. `Gemfile` runs E2E only: CocoaPods runs under it in the iOS
build. A native change needs no class of its own — `test-e2e.yml`'s build jobs
already restore the app from a cache keyed on the native inputs, so a
JavaScript-only change reruns the suite without recompiling anything (a Debug
build loads its JavaScript from Metro).

#### The audit's failure policy

`pnpm audit` makes one request to the registry's advisories endpoint, and that
endpoint is the family's known staller — 5s to 102s for identical payloads has
been measured on a day it was otherwise healthy. Three things follow, and all
three are already set for you:

- The step carries `timeout-minutes: 5`, so a stall is ended by a named step
  rather than by a job-level cap that tells you nothing about which step hung.
- The step sets its **own** `PNPM_CONFIG_FETCH_TIMEOUT` (and, for anything in
  it that shells out to npm, `NPM_CONFIG_FETCH_TIMEOUT`) at `270000` — just
  under its own 5-minute bound. That belongs on the step, not on the workflow:
  a workflow-level fetch timeout is normally sized for an installer's cold
  path, and when a sibling repo set one to 60s it silently overrode this step's
  budget and turned `main` red at 61s with only `code undefined:` in the log.
  If you set a fetch timeout in your own `ci.yml`'s `env:`, it will not reach
  this step — that is deliberate.
- `audit-soft-on-pr` (default `true`) makes a failing audit advisory on a
  `pull_request` and blocking everywhere else. A new advisory published against
  a transitive dependency should not stop a review that has nothing to do with
  it, but it must still turn `main` red. Set it to `false` if your repo would
  rather block the PR.

A **soft** audit still prints its findings and still shows the step as failed
in the run's summary; it just does not fail the job. If you suppress an
advisory instead, suppress it where the dependency is — `auditConfig.ignoreGhsas`
in your `pnpm-workspace.yaml` — with a per-entry reason next to the id.

### `test-unit.yml`

| Input | Default | Meaning |
| --- | --- | --- |
| `repository`, `ref`, `working-directory`, `linux-runner`, `macos-runner`, `native-cache-version` | (as above) | — |
| `coverage` | `true` | Run `coverage-script` and upload `coverage/`; otherwise run `unit-script` |
| `unit-script` | `test` | Script run when `coverage` is off |
| `coverage-script` | `test:coverage` | Script run when `coverage` is on. Passing `coverage: true` with an **empty** `coverage-script` silently falls back to `unit-script` (`${{ inputs.coverage && inputs.coverage-script \|\| inputs.unit-script }}`) and then uploads an empty `coverage/`; leave the default or set a real script name |
| `scripts-script` | `test:scripts` | Script that tests `scripts/` itself; empty skips this step. `check-contract` follows it: empty skips its `test:scripts` row, another name is the script it requires |
| `coverage-artifact` | `coverage` | Artifact name `coverage/` is uploaded under; a caller running two apps' Unit in one run gives each its own |
| `coverage-artifact-retention-days` | `30` | Retention for the uploaded `coverage/` artifact |

No outputs. Secrets: `consumer-token` (optional).

### `test-e2e.yml`

| Input | Default | Meaning |
| --- | --- | --- |
| `repository`, `ref`, `working-directory` | (as above) | — |
| `linux-runner` | `ubuntu-latest` | Runner for the Android jobs |
| `macos-runner` | `xcode-27` | Runner for the iOS jobs; its image must have the pinned Xcode |
| `native-cache-version` | `v1` | Bump to invalidate every native cache at once |
| `default-branch` | `refs/heads/main` | Fully qualified ref of the branch allowed to **write** the Gradle cache; every other ref reads it. Set it if your default branch is not `main`, or the cache is never written and every run pays a cold Gradle |
| `native-extra-globs` | `''` | Space-separated consumer-relative shell globs whose file contents join the native dependency hash (see [`docs/cache-keys.md`](cache-keys.md)) |
| `native-stack` | `''` (detect) | `expo` or `bare`, for every job: prebuild, the identifiers, Metro, the prewarm, the launch and the cache key follow it — see [Expo or bare](#expo-or-bare). A bare app also passes `dev-client: false` |
| `ios-bundle-id` / `android-package` / `ios-scheme` | `''` (read from the app) | The identifiers of the app under test, exported to every job as `IOS_BUNDLE_ID`,<br>`ANDROID_PACKAGE` and `IOS_SCHEME` and used as given: the launch, the Maestro `APP_ID` and the Xcode build read them first.<br>Empty reads them from the Expo config, or from a bare app's committed projects — its `android-package` is then<br>`applicationId` plus the debug build type's `applicationIdSuffix`, the id `assembleDebug` installs. See [Expo or bare](#expo-or-bare) |
| `ios` | `false` | Run the iOS build + simulator suite. Default is off because macOS bills at 10x on a private repo; on a public repo it is free, so turn it on |
| `android` | `true` | Run the Android build + emulator suite |
| `xcode-version` | `''` | Xcode version to select; empty takes the pinned one ([Platform versions](#platform-versions)), never the runner's default (folded into the iOS cache key) |
| `android-api-level` | `'37.0'` | Emulator system image, `default`, as Google names it ([Platform versions](#platform-versions)) |
| `maestro-version` | `2.12.0` | Maestro CLI version (kept equal to `scripts/lib/versions.sh`) |
| `maestro-sha256` | `''` | SHA-256 of `maestro-version`'s release archive. Empty for the pinned version, whose checksum `scripts/lib/versions.sh` holds; required for any other, because the install refuses bytes it cannot verify |
| `flows` | `.maestro` | Flows directory, consumer-relative |
| `include-tags` / `exclude-tags` | `''` | Passed to Maestro when non-empty |
| `suite-timeout-minutes` | `10` | Per-attempt bound; the step's own timeout is this plus 5 |
| `dev-client` | `true` | Launch via the `expo-development-client` deep link, Metro `--dev-client`. On Android 37 and newer the app is first granted `ACCESS_LOCAL_NETWORK`, which Expo SDK 58's dev launcher otherwise asks for on screen before it follows the link. A bare React Native app has no dev-client launcher: pass `false`, and it is launched plainly - see [A bare app's E2E build](#a-bare-apps-e2e-build)<br>On iOS a hosted runner does not load a dev client reliably: see `ios-configuration`. |
| `ios-configuration` | `''` | Xcode configuration for the iOS E2E app. Empty chooses by the native stack: **Release for an Expo app, Debug for a bare one** ([decision 0029](decisions/0029-ios-e2e-configuration-by-stack.md)).<br>`Release` embeds the JS bundle and leaves the dev launcher out, so the app runs on `simctl launch` alone -<br>no Metro, no deep link, no iOS "Open in <app>?" prompt. Forces `dev-client` off for the iOS jobs;<br>Android is unaffected. A Release bundle reads `.env.production`: pass the values E2E needs, such as the mock API's URL, in `environment-variables`.<br>An Expo app's `Debug` build loads its JS through the dev client, which gives its manifest request 10 seconds while Expo's server fingerprints the project to answer it: a hosted macOS runner missed that on every try. A bare app's `Debug` build has no dev client and loads its bundle from Metro directly, and keeps its `__DEV__` code. Changes the cache key, so the two configurations never share a build |
| `environment-variables` | `{}` | Flat JSON object of non-secret variables exported before each platform's prebuild and, in each suite job, before Metro, the mock API and the setup script:<br>a `Release` iOS build embeds them in its bundle, and a `Debug` app (every Android one) loads its JavaScript from Metro, which inlines `EXPO_PUBLIC_*`.<br>A `Release` build resolves `.env.production` at build time and an exported variable wins over the dotenv file -<br>this is how you point an E2E build at a mock API. Folded into the iOS app and Android APK cache keys, so two values never share a build |
| `mock-api-command` | `''` | Command that starts the app's mock API, run in the working directory with `MOCK_API_PORT` set to `mock-api-port`. Started in the background before the suite, waited for until it answers HTTP, and stopped after the suite, pass or fail. Empty starts none |
| `mock-api-port` | `8082` | Host port the mock API listens on: reversed into the Android emulator, and what `mock-api-command` is waited for on. `8082` is the family's port base (8080) plus the mock API's offset. Empty disables the reverse and the wait.<br>A self-hosted runner's `WORKFLOWS_PORT_OFFSET` is added to it, and the iOS app is told the result at launch<br>([running beside other jobs on a self-hosted Mac](#running-beside-other-jobs-on-a-self-hosted-mac)) |
| `e2e-setup-script` / `e2e-teardown-script` | `''` | Consumer-relative hook scripts (setup: missing file is fatal; teardown: always runs) |
| `suite-command` | `''` | Command the Android job runs in the working directory in place of the Maestro suite, once the emulator, Metro, the mock API and the setup script are up and the app is launched. Bounded by `suite-timeout-minutes`, never rerun. It reads its own part of `android-shards` from `WORKFLOWS_SUITE_SHARD`. `test-stories.yml` uses it for the stories |
| `android-shards` | `["1/1"]` | JSON list of the parts the Android suite is split into, one emulator job each (`["1/2","2/2"]`). Only for a `suite-command`: the Maestro suite itself is not split, so every part would run all of it. With more than one, each job uploads its forensics as `<android-forensics-artifact>-<index>` |
| `ios-artifact` | `ios-app` | Artifact name between `build-ios` and `ios` |
| `android-artifact` | `android-apk` | Artifact name between `build-android` and `android` |
| `ios-forensics-artifact` / `android-forensics-artifact` | `forensics-ios` / `forensics-android` | Artifact names the forensics are uploaded under ([forensics](forensics.md)). Artifact names are unique in a run, so a caller running two apps' E2E in one run gives the second its own names, these and `ios-artifact` / `android-artifact` |

Outputs: `ios-result`, `android-result` (`success`/`failure`/`cancelled`/`skipped`).
Secrets: `consumer-token` (optional).

### `test-stories.yml`

An app's user stories, written with
[`@blinkbitcoin/story-contract`](../packages/story-contract/README.md), run three ways. Each is
`none` until you turn it on, and one that is off starts no machine:

| Adapter | What it proves | Cost |
| --- | --- | --- |
| `jest` | The app's own code, screens and backend calls, on a simulated phone, as Android and as iPhone | Seconds a story |
| `browser` | How the app looks, in a real browser on its web build | Seconds a story |
| `emulator` | The built app on an Android emulator | About two minutes a story |

```yml
  # The user stories. Each is none, smoke (a few that touch the most) or full.
  # Jest also affected: on a pull request the stories the change can affect, elsewhere all.
  # What is on here blocks the pull request.
  stories:
    name: Stories
    needs: unit
    uses: blinkbitcoin/shared-workflows/.github/workflows/test-stories.yml@<sha> # vX.Y.Z
    with:
      jest: affected
      browser: none
      emulator: none
      jest-shards: 4
      setup-script: dev/bin/stories-setup.sh
```

They run cheapest first, and each starts only when the one before it passed or is off. The
`Summary` job writes one page: what each adapter did, every red story with the step that failed
and the command that runs it on a computer (`pnpm stories:jest --id send-076 --phone android`),
and whether the fault was a story, a service the stories need or the machine. It fails unless
everything that is on passed, so it is the one check to require. Stories no run can play yet (a
step nobody has written, a changed story waiting for review) do not fail it: the page counts them. A workflow of your own with
`workflow_dispatch` and `keep-going: true` gives a button that runs any of them without
blocking anything.

The app has the scripts that page names, `stories:jest`, `stories:browser` and
`stories:emulator`: `story-contract run --config <config>` with `--jest`, `--web` or neither.
The browser stories run in the machine's own Google Chrome, which GitHub's machines have; the app
installs `playwright-core` and no browser. A self-hosted machine needs Chrome installed.

| Input | Default | Meaning |
| --- | --- | --- |
| `repository`, `ref`, `working-directory`, `linux-runner`, `macos-runner`, `native-cache-version` | (as above) | — |
| `jest` | `none` | The stories in Jest: `none`, `smoke` (the configuration's `contract.smoke`), `affected` ([only the stories a change can affect](#only-the-stories-a-change-can-affect)) or `full`. Any other word fails the `Plan` job |
| `browser` | `none` | The stories in a browser: `none`, `smoke` or `full` |
| `emulator` | `none` | The stories on an Android emulator: `none`, `smoke` or `full` |
| `jest-shards` | `1` | How many machines a full or affected Jest run is split over, for each of the two phones. A smoke run always takes one |
| `jest-cache` | `true` | Use again what Jest compiled in an earlier full run of the default branch, so a machine does not compile the whole app before its first story ([`docs/cache-keys.md`](cache-keys.md)) |
| `browser-shards` | `1` | How many machines a full browser run is split over |
| `emulator-shards` | `1` | How many emulators a full run is split over |
| `keep-going` | `false` | Start the next adapter although the one before it failed |
| `config` | `user-stories/story-contract.config.mts` | The story-contract configuration, consumer-relative |
| `setup-script` | `''` | Consumer-relative script that starts what the stories need (the backend, the fixture service, for the browser the web app) and returns once it answers. `STORIES_ADAPTER` is `jest` or `browser`, and unset on the emulator. A missing file is fatal |
| `teardown-script` | `''` | Consumer-relative script run after the stories, pass or fail |
| `services-script` | `''` | Consumer-relative script that checks the outside services the stories need: a line for each that does not answer, and a non-zero exit when there is one. Run before the stories, which do not start then, and again when any was red, so the summary tells an outage from a bug. It fails the run either way. `STORIES_WITHOUT` holds the requirements whose stories were left out, whose services need no answer |
| `needs-secrets` | `''` | Requirements (space separated, such as `credentials:payments`) whose stories need `stories-secrets`. They are left out, and counted in the summary, when one of those secrets is not there, as on every fork's pull request: the other stories run, and a warning on the run and in the summary names the secret. The emulator always leaves them out, for its app is an artifact anyone can download |
| `environment-variables` | `{}` | Flat JSON object of non-secret variables for the setup script, the stories and the emulator's app |
| `emulator-timeout-minutes` | `300` | How long the stories may take on each emulator |
| `android-package` | `''` | Android application id, for the emulator. Empty reads it from the app |
| `native-stack` | `''` | The emulator app's native stack, `expo` or `bare`. Empty reads it from the app |
| `native-extra-globs` | `''` | Extra globs hashed into the emulator app's cache key ([`docs/cache-keys.md`](cache-keys.md)) |
| `dev-client` | `true` | Launch the emulator's app through the `expo-development-client` deep link; `false` for a bare React Native app |
| `mock-api-port` | `8082` | Host port of the backend, reversed into the emulator so the app's localhost URLs work unchanged |

No outputs. Secrets, both optional: `consumer-token`, and `stories-secrets`, `NAME=value` lines
given to the Jest and browser runs alone and masked in their logs. Each value is at least 8
characters, and is blanked out of the reports before they are uploaded; a picture of a screen that
shows one is not. A line whose value is empty (`PAY_KEY=${{ secrets.PAY_KEY }}` where that secret
is not there) counts as a missing secret. Name the requirements that need them in `needs-secrets`. A Dependabot pull request
reads the repository's Dependabot secrets, so set it there too.

#### Only the stories a change can affect

`jest: affected` keeps a pull request to the stories its change can break, and runs them all
everywhere else: on a push to the default branch, in the merge queue, by hand. Let a release wait
for that run, for what the selection could miss is found there.

- **The record.** A run of all the stories notes which of the app's files each story ran a
  function of. The default branch keeps the record in the Actions cache, for a push, a schedule or
  a run by hand that names no `ref` or `repository`.
- **The change.** Everything that differs between the recorded commit and the pull request as it
  would be merged, so also what was merged since.
- **What runs.** When only the insides of functions changed, the stories that ran those files. With
  them always run the stories whose own test changed, those that were red or new when the record
  was made, and the smoke set. A change to types, comments, unit tests or Markdown alone affects
  none.
- **Anything else runs every story**, and the summary names the file or the reason: a file that is
  new or gone; one that changed outside its functions (an exported constant, a style sheet, a text
  of the app, an import of another module); one that is no code, such as `pnpm-lock.yaml`, or that
  no story ran; no record yet, or a recorded commit that cannot be fetched. Name the files no
  story in Jest reads, such as `ios/**`, in the configuration's `contract.jest.ignore`.

Expect it to help small fixes. A dependency update, a new screen and a new text run every story, and
so does a change to a file all of them run, such as the app's root.

What it cannot see: a story that would run the changed file only because of the change, and a
change outside the repository, such as the backend's image. Without a smoke set, a pull request
that affects no story passes having played none, and the summary says so.

### `build-web.yml`

| Input | Default | Meaning |
| --- | --- | --- |
| `repository`, `ref`, `working-directory` | (as above) | — |
| `linux-runner` | `ubuntu-latest` | Runner for every job |
| `macos-runner`, `native-cache-version` | (unused) | — |
| `e2e` | `true` | Run the web E2E suite (Playwright) against the export |
| `deploy` | `false` | Publish to GitHub Pages. `cd-web.yml` passes a constant `true`, and runs at a release through `dispatch-on-release` (see [the `build-web.yml` callers](#build-webyml-pr-closedyml-pr-titleyml-callers)); `ci-web.yml` leaves it off. Every calling job grants `pages: write` + `id-token: write`, with `deploy` off too: the `Deploy` job declares them, and GitHub checks them before the run starts |
| `base-url` | `''` | Baked into the export via `EXPO_PUBLIC_BASE_URL`, and exported under the same name to the Playwright suite so the consumer's preview server can serve the export under that path |
| `build-script` | `build:web` | Script that exports the web build |
| `build-arguments` | `''` | Extra flags appended to the export script |
| `output-directory` | `dist` | Consumer-relative export output directory |
| `e2e-script` | `test:e2e:web` | Script that runs the Playwright suite |
| `e2e-browsers` | `chromium` | Space-separated browsers for `playwright install` |
| `docs-patterns` | `''` | Extra `\|`-joined POSIX ERE alternatives added to the built-in docs pattern, same as `check.yml`; docs are irrelevant to the web class |
| `web-ignore-patterns` | `''` | Extra `\|`-joined POSIX ERE alternatives for paths the web build and its Playwright suite never read, **added to** the built-in list behind `web-changed` (see [the suite classes](#the-suite-classes)) |

Jobs: `Changes`, `Build`, `E2E`, `Deploy`. `Changes` runs the same classifier
as `check.yml`, with a byte-identical base-sha expression, and `Build` —
and with it `E2E` and `Deploy` — skips when `web-changed` is `'false'`. A
`release` event has no base, so it fails open: a release always builds and
deploys.

Outputs: `page-url` (empty unless `deploy` is true), `web-changed`. Secrets:
`consumer-token` (optional).

### `pr-title.yml`

| Input | Default | Meaning |
| --- | --- | --- |
| `repository`, `ref`, `working-directory`, `linux-runner`, `macos-runner`, `native-cache-version` | (as above) | — |

No outputs. Secrets: `consumer-token` (optional). Lints
`github.event.pull_request.title` against Conventional Commits on whatever
`pull_request` event the caller wires it to. `check.yml`'s `commits`
toggle already lints the same title on `opened`/`synchronize`, so the caller
above only adds `edited` (guarded by `github.event.changes.title != null`, since
`edited` also fires for a body-only edit).

### `pr-closed.yml`

`on.workflow_call: {}` — no inputs, outputs or secrets. The caller must grant
`permissions: actions: write` for the cancel step and `contents: write` for the
`badges-cleanup` job, which removes the closed branch's `badges/<branch>/`
directory from `gh-pages` (see [`publish-badges.yml`](#publish-badgesyml)). A fork PR skips the
cleanup job: its run has no token that could push to the base repository, and
`publish-badges.yml` skipped it on the way in for the same reason, so there is nothing
to remove.

### `publish-badges.yml`

Renders and publishes this branch's CI badges to the consumer's own `gh-pages`
branch, as `badges/<branch>/{unit,e2e,coverage,security}.svg` (plus a `.json` sibling per
badge, the shields.io endpoint shape). The README embeds `main`'s through
`raw.githubusercontent.com/<owner>/<repo>/gh-pages/badges/main/coverage.svg`,
the way a workflow-status badge takes `?branch=main`; every other branch gets
its own directory, and `pr-closed.yml` drops it when the PR closes.

**Rendering and publishing both live here.** The renderer is
`@blinkbitcoin/app-tooling`'s `gen-badges` program, which
`scripts/ci/gen-badges.sh` runs from this repository's own checkout, in the
consumer's root: the same commit as the workflow, so your repository needs no
script, no copy and no installed package for it. A consumer that draws its own
badges names its package script in `badges-script`, and that script runs
through `scripts/checks/run-script.sh` instead, with the environment below.
Publishing is `scripts/ci/publish-badges.sh` and the gh-pages mechanics behind
it (`scripts/ci/gh-pages-lib.sh`: orphan creation on the first publish; on a
rejected push, the badge write is re-applied onto the fresh tip rather than
replayed as a commit, because two publishes for one branch - or a PR-close
cleanup against that branch's in-flight publish - touch the same paths and no
merge of derived content can resolve that).

To render the same badges on a laptop, run the program from the installed
package with the same environment, after your coverage run:

```sh
pnpm exec gen-badges --local   # into coverage/badge: Unit and E2E as success, Security from .security/verdict.json
```

`--local` is what a `make gen-badges` recipe calls; `BADGE_UNIT=... pnpm exec
gen-badges` still renders exactly what the environment says.

`gen-coverage-badge` and `gen-status-badge` render one badge each, for a layout that
wants only one. A copy of the renderer in your repository (`scripts/badges/`,
where the template kept it) is a `no-copy` row in the contract check: see
[No copies of this family](#no-copies-of-this-family).

| Input | Default | Meaning |
| --- | --- | --- |
| `repository`, `ref`, `working-directory`, `linux-runner`, `macos-runner`, `native-cache-version` | (as above) | — |
| `unit-result` | **required** | The caller's `needs.unit.result` |
| `e2e-result` | **required** | The caller's `needs.e2e.result` |
| `docs-only` | `false` | `check.yml`'s `docs-only` output; `'true'` skips the job |
| `unit-label` / `e2e-label` | `Unit` / `E2E` | Text on the left half of each status badge |
| `security-verdict` | `''` | `check-security.yml`'s `verdict` output, as it is. Empty renders no security badge, so the published one stays |
| `security-label` | `Security` | Text on the left half of the security badge |
| `coverage-artifact` | `coverage` | Artifact holding the consumer's `coverage/` directory (`test-unit.yml` uploads it under this name). Downloaded only when `unit-result` is `success` |
| `badges-script` | `''` | Consumer script that renders the badges into `badge-directory` instead of `gen-badges`. Empty renders with `gen-badges`. The default used to be `badges:render`: pass that to keep a renderer of your own |
| `badge-directory` | `coverage/badge` | Consumer-relative directory the badges are rendered into and `publish-badges.sh` copies from |

No outputs. Secrets: `consumer-token` (optional). The calling job must grant
`permissions: contents: write` — this is the only job in the family that
writes, and the scope is declared on the job rather than at the top of the file
for exactly that reason.

**The environment the renderer is handed**, `gen-badges` or a
`badges-script` of your own: `BADGE_OUT_DIR`, `BADGE_UNIT`, `BADGE_E2E`,
`BADGE_UNIT_LABEL`, `BADGE_E2E_LABEL`, `BADGE_SECURITY` (empty, or the verdict
line to render `security.svg` from) and `BADGE_SECURITY_LABEL`. `gen-badges`
also reads `BADGE_COVERAGE` (`measure`, `failing`, `pending` or `skip`; derived
from `BADGE_UNIT` when unset) and `BADGE_COVERAGE_SUMMARY` (default
`coverage/coverage-summary.json`). `run-script.sh` runs `pnpm run NAME` with no
arguments, which is why everything variable arrives as environment.

**Guards.** The calling job runs under `always()`, so a *failed* Unit still
publishes a red badge. Five cases are excluded, two by the caller and three by
this workflow:

| Case | Why |
| --- | --- |
| an upstream job was `cancelled` | a cancelled run says nothing about the branch |
| the change was docs-only | the jobs the badges describe never ran |
| both `unit-result` and `e2e-result` are `skipped` | the same, for a change neither suite could see |
| `github.event_name == 'release'` | a release is not a branch |
| the PR came from a fork | its token cannot push to the base repository |

**Only a Unit *failure* writes a coverage placeholder.** A *skipped* Unit
renders no coverage badge at all, and `publish-badges.sh` copies only what was
rendered — so a docs-only PR leaves the branch's published coverage badge
exactly as it was instead of blanking it.

**A skipped suite's status badge is not published either.** When one suite
ran and the other was skipped by its class, `publish-badges.sh` drops the
skipped suite's `unit.*` or `e2e.*` from what it copies, whatever the
renderer drew for `skipped`. A flows-only merge to `main` then updates the E2E
badge and leaves the Unit badge showing the last run that looked.

**No security verdict, no security badge.** An empty `security-verdict` (the
caller skipped `check-security.yml` on a docs-only change) renders no
`security.svg`, and `publish-badges.sh` copies only what was rendered, so the
branch's published security badge stays as it was.

**Coexistence with GitHub Pages.** `build-web.yml`'s `deploy` job publishes the web
export through `actions/deploy-pages`, which is an *artifact* deploy and reads
no branch, and the badges are served from `raw.githubusercontent.com` rather
than from the Pages site. The two therefore do not collide — **provided the
repository's Pages source stays "GitHub Actions"**. Switching it to "Deploy
from a branch → gh-pages" would put every badge commit in a fight with every
web deploy and publish the badge directory as the site.

**Two repository settings** go with this, both one-time: keep that Pages
source, and exempt `gh-pages` from any ruleset that requires a pull request, so
the default `GITHUB_TOKEN` can push to it. The branch itself needs no
preparation — the first publish creates it as a true orphan (no parent, and
no copy of the consumer's source tree) — unless a ruleset blocks branch
creation outright.

### `check-code-scanning.yml`

| Input | Default | Meaning |
| --- | --- | --- |
| `repository`, `ref`, `linux-runner` | (as above) | — |
| `working-directory` | `.` | Unused: CodeQL reads the whole checkout, and the configuration's `paths-ignore` is what scopes it |
| `macos-runner`, `native-cache-version` | (unused) | — |
| `languages` | `javascript-typescript` | Comma-separated CodeQL languages; also the `category` the SARIF is uploaded under |
| `configuration-file` | `./.github/codeql/codeql-config.yml` | Consumer-relative CodeQL configuration, optional: merged over the family's defaults (your `paths-ignore` entries are added; `name`, `queries` and `packs` replace them) |
| `docs-patterns` | `''` | Extra `\|`-joined POSIX ERE alternatives **added to** the built-in docs pattern, same as `check.yml` |

Outputs: `docs-only` (`'true'` when nothing but docs changed, so no analysis
ran). Secrets: `consumer-token` (optional).

Two jobs. `changes` runs the **same** classifier `check.yml` does — the same
`scripts/ci/changed-class.sh`, from the same `.workflows/` self-checkout, with a
byte-identical `BASE_SHA` expression (`test/workflow-shape.bats` compares the
two). `code-scanning` ("Code scanning") is gated on `docs-only != 'true'`, resolves the configuration
(`scripts/ci/resolve-code-scanning-config.sh`: the family's defaults with your
file merged over them, written to `.codeql-config.yml`) and runs
`github/codeql-action/init@v4` + `analyze@v4` with no build step: JS/TS is
extracted from source. The `.workflows/` checkout the resolver needs stays out
of the database because the defaults' `paths-ignore` names it. Permissions escalate on `code-scanning` only — `actions: read`
for the workflow metadata and `security-events: write` for the SARIF upload,
with `contents: read` re-declared because naming `permissions:` at all resets
the scopes you do not name.

A `schedule` event has no base sha, so the classifier fails open with
`docs-only=false` and everything is analysed. That is the point of a weekly
cron: a query published since the last push gets to run against an idle `main`.

A caller wires it up like this — note the absence of `paths-ignore`, which would
be a second, narrower docs rule beside the `changes` job (the same defect the
family removed from `ci.yml`):

```yaml
# .github/workflows/ci-code-scanning.yml
name: CI / Code scanning
on:
  push:
    branches: [main]
  pull_request:
    branches: [main]
  schedule:
    - cron: '17 6 * * 1'
permissions:
  contents: read
concurrency:
  group: ci-code-scanning-${{ github.ref }}
  cancel-in-progress: true
jobs:
  code-scanning:
    name: Analyze
    # A called workflow can only NARROW the caller's token, so the code-scanning job's
    # `security-events: write` has to be granted here or the run dies as a
    # startup_failure before any job begins.
    permissions:
      contents: read
      actions: read # workflow metadata for the SARIF upload
      security-events: write # upload the SARIF results
    uses: blinkbitcoin/shared-workflows/.github/workflows/check-code-scanning.yml@3ec826bdaf20eaed38774915bd9924ca447c9538 # v0.34.0
```

**Leave this out of the required-checks ruleset.** CodeQL here is
informational: a pack download that times out, or an org-level Advanced
Security toggle that is off, must not be able to block a merge. On a private
repository the analysis needs GitHub Advanced Security enabled at the org
level; on a public one it is free.

#### The config file, and why an inline marker beats a dismissal

The family ships the configuration: `security-and-quality` queries, the
alert-suppression pack and a `paths-ignore` for the directories nobody scans
(`ios`, `android`, `dist`, `coverage`, `vendor/bundle`, `.expo`, `.workflows`,
`.claude/worktrees`). **You need no file.** A `.github/codeql/codeql-config.yml`
of your own is merged over it: your `paths-ignore` entries are added to the
family's, and `name`, `queries` and `packs` replace the defaults when you set
them. Any other key is an error naming it, because the merge would drop it
silently. Two entries in the defaults carry the weight:

```yaml
queries:
  - uses: security-and-quality
packs:
  - codeql/javascript-queries:AlertSuppression.ql
```

**If you pass more than one language**, two things in this shape stop being
right, and neither fails loudly:

- A **top-level `packs:` list is only valid for a single-language analysis**.
  With two or more languages CodeQL wants the list keyed by language
  (`packs: {javascript: [...], python: [...]}`), and `AlertSuppression.ql` above
  is the *JavaScript* pack's query — each language needs its own.
- The workflow's upload `category` is `/language:${{ inputs.languages }}`, so a
  comma-separated input produces one category like
  `/language:javascript-typescript,python`. Code scanning expects one category
  per language, so a multi-language consumer should call this workflow once per
  language (a matrix in the caller) rather than passing a list.

The template passes one language and hits neither.

`AlertSuppression.ql` is what makes an inline

```ts
// Why this cannot happen here.
// codeql[js/some-rule-id]
const value = untrusted;
```

marker actually suppress one finding. A marker alone on its line covers that
line **and the one immediately below it**, so it has to be the last line before
the code: the reason belongs *above* the marker. Putting it between the marker
and the code makes the marker cover the reason, and the finding quietly stays
open. **Without that pack the marker is ignored either way**: the comment sits
in the file looking like it works while the alert keeps re-opening (esign lost
three rounds to the same JWT false positive that way).

Prefer a marker over dismissing the alert through the API or the UI. A
dismissal is keyed to the alert's fingerprint, so it evaporates the next time
the file moves or the surrounding lines shift, and it is invisible in review. A
marker travels with the code, is reviewed with the diff that adds it, and
silences exactly one site rather than the whole query — a real finding of the
same rule somewhere else still shows up.

### `check-security.yml`

Jobs: `Settings`, `Dependencies`, `Code`, `Policy`, `Bill of Materials`, `Bundle`,
`Mobile`, `Binaries`, `Review`, `Review codebase`, `Verdict`.

The family's security scanners, run in CI against your repository. Every
scanner, the settings resolver and the merge live **here**: the runners under
`scripts/security/`, the modules they call in `packages/app-tooling/src/lib/`.
`@blinkbitcoin/app-tooling` ships the same files, so running them on a laptop
is the package's program:

```bash
pnpm exec check-security              # every job your settings switch on, then the verdict
pnpm exec check-security code         # one scanner, then its own verdict
```

A green laptop and a green pipeline are the same claim. **You ship no scanner
code.** You keep `security-settings.json` (optional: without it the defaults
apply; `@blinkbitcoin/app-tooling/security-settings.json` is every key at its
default, ready to copy) and the files it names: your own Semgrep rules
(`jobs.code.rules`, added to the React Native rules the package already runs;
a directory there also has its `semgrep --test` fixtures run first, and a
failing one fails the job),
and a `.mobsf` with reasoned mobsfscan suppressions if you need one. A
`.semgrepignore` lists only paths the package does not already skip
(`node_modules`, `ios`, `android`, `dist`, `coverage`, `vendor/bundle`,
`.expo`, `.claude/worktrees`, `.workflows`). A copy of the scanners in your repository is a `no-copy.security`
failure in the contract check.

**Every job installs your dependencies** (the `setup` action's
`pnpm install --frozen-lockfile`). The runners themselves come from the
`.workflows/` checkout and need only node, but the `Bundle` and `Mobile`
scanners call your `expo` (or, on a bare React Native app, your `react-native`)
out of `node_modules`, and one job shape for all of
them keeps the node every job resolves the settings with the same. **Every job
here, and only these, installs the scanners** from your `.mise.toml`
(`osv-scanner`, `semgrep`, `"pypi:mobsfscan"`): every other workflow's jobs leave
them out, which saves about 40 seconds of setup in each check job and over 90 in
`pr-title.yml` and `pr-store-notes.yml`. Key them in `[tools]` by exactly those
names; under another name (`"pipx:semgrep"`) every job installs them again.
`"pypi:mobsfscan"` needs mise 2026.9.7 or newer, the release that renamed the
`pipx:` backend to `pypi:`; an older mise fails with "pypi is not a valid plugin
name". `sync-tooling` writes `min_version = "2026.9.7"` into `.mise.toml` so
`mise install` says to upgrade, and `doctor` fails below it (CI installs a current mise).

**What decides whether a scanner runs.** Two things, together. The input below is
what this *stage* allows, and `security-settings.json` in your repository is what
your repository wants; a caller may narrow and may never widen. A job-level
`if:` cannot read a file, so the `Settings` job runs the settings resolver over your
`security-settings.json` once and publishes the answer as job outputs the other jobs read. Values —
`severity`, `failOn` — are never inputs here: they live in
`security-settings.json`, with environment twins that win over it.

`"enabled": false` in `security-settings.json` (or `SECURITY_ENABLED=false`)
switches everything off, and every job then skips. A skipped job is green, so
`require-green-workflow` never waits on it. If the gate is on but every scanner
is off, the `Verdict` job fails rather than reporting a clean run: a pipeline
that scans nothing while reporting green is worse than one that is red.

| Input | Meaning |
| --- | --- |
| `repository`, `ref`, `working-directory`, `linux-runner`, `macos-runner`, `native-cache-version` | The family's common six. `macos-runner` and `native-cache-version` are unused here and carried for consistency |
| `dependencies` | Allow the dependency scanner (`check-security dependencies`, osv-scanner over the lockfile). Default `true` |
| `code` | Allow the source scanner (`check-security code`, Semgrep's TypeScript, secrets and OWASP packs, this package's React Native rules plus your `jobs.code.rules`). Default `true` |
| `policy` | Allow the install-policy scanner (`check-security policy`, your `pnpm-workspace.yaml` install policy). Default `true` |
| `sbom` | Allow the bill of materials (`check-security sbom`). Also uploads `sbom.cdx.json` as the `security-sbom` artifact (`<artifact-prefix>-security-sbom` with a prefix), kept 90 days. Default `false` |
| `native-stack` | `expo` or `bare`, for the two scanners below. Default empty: detected, as in [Expo or bare React Native](#expo-or-bare-react-native) |
| `bundle` | Allow the bundle scanner (`check-security bundle`), which reads what the JavaScript bundle gives away. Expo: `expo export` of every platform in `bundle.platforms`.<br>Bare: `react-native bundle` per platform, `--dev false`, minified only where the platform does not build with Hermes, as its release does. Default `false` |
| `mobile` | Allow the native project scanner (`check-security mobile`, mobsfscan). Expo: over a fresh prebuild in a temporary copy, never the working tree's `ios/` and `android/`.<br>Bare: over the committed `ios/` and `android/`, in place, with no prebuild and no installed dependencies needed. Default `false` |
| `binaries` | Allow the MASTG checks over the release's built binaries (`check-security binaries`). Needs `release-tag`. Default `false` |
| `review` | Allow the LLM review of the change (`check-security review`). Gets every commit and tag and, on a pull request, its base, as a partial clone: the diff fetches the base's copy of each changed file, in one batch, with the checkout's token. It reads the package's own `security-review.prompt.md`, then your repository's, if you have one, as an addendum. Default `false` |
| `review-codebase` | Allow the LLM security review of the whole codebase, with OpenAnt (`check-security review-codebase`). The build is cached, keyed on the OpenAnt commit `scripts/security/review-codebase.sh` pins. Default `false` |
| `review-full-range` | Review everything since the last release tag rather than the pull request's diff. Default `false` |
| `release-tag` | The release whose `.apk`, `.aab` and `.ipa` assets `binaries` checks. Default empty; with `binaries` on and no tag, the job fails naming the fix |
| `environment-variables` | Non-secret environment for every job, as a flat JSON object: `SECURITY_LLM_PROVIDER`, `SECURITY_LLM_MODEL`, `SECURITY_LLM_EFFORT`, `SECURITY_LLM_EXTRA_PARAMS`,<br>`OPENAI_BASE_URL`, and any `SECURITY_*` twin of a `security-settings.json` setting. Default `{}` |
| `sarif-upload-enabled` | Upload the SARIF to code scanning, from the default branch only (see below). Default `true`. Off makes the run say so<br>with a warning and a summary line rather than go quiet, and the verdict still applies the threshold |
| `artifact-prefix` | Name for this call's artifacts, for a caller that calls this workflow more than once in one run (see below). `my-app` makes them `my-app-security-sarif-<job>` and `my-app-security-sbom`,<br>and the code scanning category `my-app-security`. Lowercase letters, digits and inner hyphens, at most 64 characters, not containing `security-sarif`; anything else fails the `Settings` job. Default empty: the plain names |

Secrets: `consumer-token`, only for a private consumer repository, and
`OPENAI_API_KEY` / `ANTHROPIC_API_KEY` for the two LLM jobs. The keys reach the
`Review` and `Review codebase` scan steps and no other step; without them those jobs
report skipped, never clean. There is no docs-only output: the caller already
has `docs-only` from `check.yml`, and a second docs classifier would be a
second rule that drifts.

**Output: `verdict`**, for a badge. One line of JSON, which
`publish-badges.yml`'s `security-verdict` input takes as it is:

| Value | When |
| --- | --- |
| `.security/verdict.json`, `{"verdict","highest","canBlock"}` | the `Verdict` job ran and the merge wrote the file |
| `{"verdict":"fail"}` | a scanner job failed (it reported nothing to the merge); the `Verdict` step failed, or never ran<br>because a step before it failed, without writing the file; or the configuration job failed (a broken `security-settings.json`, or a refused `artifact-prefix`) |
| `{"verdict":"disabled"}` | `security-settings.json` switches the gate off |
| empty | the merge succeeded but wrote no `verdict.json` |

`scripts/security/verdict-output.sh` sets it, in a step of its own at the end of
the `Verdict` job that runs even when the `Verdict` step failed on findings: that
run is the one a badge most needs to show. It is called by its `.workflows/`
path rather than `$WORKFLOWS_DIR`, so it still reports `fail` when Setup is what
failed.

**The three stages.** A scanner runs where what it reads exists. The template
calls this workflow three ways; the inputs say which scanners a stage allows,
and your `security-settings.json` still decides which of those actually run:

| Stage | Caller | Inputs on |
| --- | --- | --- |
| Every pull request, every push to `main` | `ci.yml` | `dependencies`, `code`, `policy`; `review` on pull requests |
| The release pull request (release-please's branch) | `ci.yml` | the above plus `bundle`, `review-codebase`, `review-full-range` |
| The production dispatch, before any store job | `publish-production.yml`'s `security` job (the template's `cd-production.yml` calls the pipeline) | `binaries`, `mobile`, `bundle`, `sbom`, with `release-tag` and `ref` set to the tag |

**Calling it twice in one workflow run.** Each scanner's SARIF travels as a
run-scoped artifact named after the scanner (`security-sarif-<job>`), and
artifacts belong to the run, not to the call. A second call in the same run -
two apps, or two configurations side by side in one workflow - therefore passes
its own `artifact-prefix`: its uploads become `<prefix>-security-sarif-<job>`,
its `Verdict` job downloads `<prefix>-security-sarif-*` and so merges its own
SARIF only, and its code scanning upload takes the category `<prefix>-security`,
so the two calls' alerts do not replace each other. One of the calls may keep the
empty default. `scripts/security/artifact-prefix.sh` refuses a prefix that could
let one call's pattern match the other's names (a glob character, a capital, or
the text `security-sarif`). Every upload overwrites, so re-running a failed job
replaces its artifact rather than failing on the name. The template calls it once
from `ci.yml` and once through `cd-production.yml` (the `security` job of
`publish-production.yml`, which that caller runs), which are separate runs,
and needs no prefix.

The release pull request's CI run is a `workflow_dispatch` on its branch, not a
`pull_request` event, so a caller recognises it by `github.ref_name` starting
with `release-please--`; `github.head_ref` is empty there. The production stage
carries no LLM environment: the family keeps model calls out of CD lanes.

**Permissions your caller must grant.** The `Verdict` job is the only one that
escalates, and it asks for `security-events: write` plus `actions: read`. A
called workflow can only narrow the caller's token, so a caller that grants less
does not get a failed step — the whole run dies as a `startup_failure` with no
jobs at all.

**Code scanning, from the default branch only.** Every SARIF upload makes code
scanning add a check of its own to the commit, one per tool, under GitHub's
fixed "Code scanning results" heading, which no repository can rename. On a pull
request those checks only repeated the `Security / *` jobs above them, so the
upload happens on the default branch alone: a push to `main`, or a dispatch from
it. A pull request is judged by the `Verdict` job, whose findings are
annotations on the change, and its summary says the findings were not uploaded,
without a warning, since that is the design. A pull request from a fork, whose
token is read-only whatever this workflow requests, falls under the same rule.

Before the upload, every run is named after its job (`Dependencies`, `Code`,
`Policy`, ...), so the Security tab's tool filter and the checks on `main` read
as the jobs do rather than as `osv-scanner` or `Semgrep OSS`. The verdict has
read the files by then, so nothing it reports changes.

```yaml
# .github/workflows/ci-security.yml
name: CI / Security
on:
  push:
    branches: [main]
    # No paths-ignore: check.yml's `changes` job is this family's single
    # docs classifier, and a second, narrower copy of it here would drift from it.
  pull_request:
    types: [opened, synchronize, reopened]
permissions:
  contents: read
concurrency:
  group: ci-security-${{ github.ref }}
  cancel-in-progress: ${{ github.ref != 'refs/heads/main' }}
jobs:
  security:
    name: Security
    # The repository variable is the master switch, the same shape as
    # OTA_ENABLED and STORE_UPLOADS_ENABLED - except this one is opt-out, because
    # a generated app gets the deterministic scanners on. A skipped job is green,
    # so a repository that sets it to false never holds up a required check.
    if: ${{ vars.SECURITY_ENABLED != 'false' }}
    # A called workflow can only ever narrow the caller's token, never widen it.
    # check-security.yml's verdict job asks for security-events: write, so a
    # caller that grants less does not get a failed step - the whole run dies as
    # a startup_failure with no jobs at all, which is close to undebuggable from
    # the UI. That is not hypothetical: every CodeQL run on the first consumer
    # failed this way from the day the repository was pushed.
    permissions:
      contents: read
      actions: read
      security-events: write
    uses: blinkbitcoin/shared-workflows/.github/workflows/check-security.yml@3ec826bdaf20eaed38774915bd9924ca447c9538 # v0.34.0
```

### `check-dependency-age.yml`

| Input | Default | Meaning |
| --- | --- | --- |
| `repository`, `ref`, `working-directory`, `linux-runner` | (as above) | — |
| `macos-runner`, `native-cache-version` | (unused) | — |
| `arguments` | `''` | Extra flags for `check-dependency-age`, split on whitespace and never evaluated: `--runtime-days 14` for a tighter limit on what ships, `--flake-lock nix/flake.lock` for a lock somewhere else |

Outputs: none. Secrets: `consumer-token` (optional).

One job, `Check`, runs [the dependency age check](#dependency-age) over the
app's checkout: each runtime dependency (`dependencies`, what ships in the
app) may lag a newer release by 30 days, each development dependency
(`devDependencies`) by 90, majors included, and when the app has a `flake.lock`,
each GitHub input of its flake by 90 too. A pin the app holds back on purpose
is an exception in the `dependencyAge` section of its `app-tooling.json`, with
its reason, and does not fail the run. The job has no setup: the program is
dependency-free Node, so the runner image's own node runs it
(`scripts/checks/dependency-age.sh`), and the job's own read-only token only
lifts GitHub's anonymous rate limit for the flake lookups.

**Never on a pull request.** Whether a pin is too old moves with each release
upstream, not with the change in front of a reviewer, so a pull request that
touches no dependency would go red the day a package it never named published a
new major. The caller runs weekly and on dispatch, and its run is the signal:
a red one is a bump that is due. `sync-tooling` gives every app this caller:

```yaml
# .github/workflows/ci-dependency-age.yml
name: CI / Dependency age
# Weekly, never on a pull request: the verdict moves with releases upstream, not with the change.
on:
  schedule:
    - cron: '41 5 * * 1'
  workflow_dispatch:
permissions:
  contents: read
jobs:
  dependency-age:
    name: Dependency age
    uses: blinkbitcoin/shared-workflows/.github/workflows/check-dependency-age.yml@3ec826bdaf20eaed38774915bd9924ca447c9538 # v0.34.0
```

## Release workflows

Nine more reusable workflows cover the release path (and four [pipeline workflows](#pipeline-workflows) chain them for you): the release PR itself,
the store notes drafted into it, version/notes preparation, signed store builds,
arbitrary fastlane lanes, the GitHub release, OTA publishing, and a retry for a
promotion the green gate gave up on. They are strictly opt-in — nothing in `ci.yml` calls them — and
they follow every rule the workflows above do: `permissions: contents: read` at
the top, no workflow-level `concurrency` (the caller owns it; `publish-ota.yml`
and `publish-internal.yml` set job-level groups), self-checkout into `.workflows/`,
every `run:` a single `bash "$WORKFLOWS_DIR/scripts/..."` line, and **every secret
declared `required: false`** so a caller only passes the ones its stage needs.

The call graph, as the template's own callers wire it (solid edges are
`uses:` calls, labelled with what the call carries; dotted edges are artifacts
moving through the run). Each `cd-*.yml` caller makes one call; the
[pipeline workflows](#pipeline-workflows) own the job graph and call the
release workflows:

```mermaid
flowchart LR
  subgraph app["the app repo"]
    releasepr["cd-release.yml"]
    internal["cd-internal.yml"]
    beta["cd-beta.yml"]
    prod["cd-production.yml"]
    hotfix["cd-ota-hotfix.yml"]
    listing["cd-store-listing.yml"]
    retryapp["cd-beta-retry.yml"]
  end
  subgraph pipelines["shared-workflows at the pinned commit, pipeline workflows"]
    pinternal["publish-internal.yml"]
    pbeta["publish-beta.yml"]
    pprod["publish-production.yml"]
    plisting["publish-store-listing.yml"]
  end
  subgraph shared["shared-workflows at the pinned commit, release workflows"]
    prrelease["pr-release.yml"]
    prnotes["pr-store-notes.yml"]
    prepare["build-prepare.yml"]
    ios["build-ios.yml"]
    android["build-android.yml"]
    security["check-security.yml"]
    lane["publish-store.yml"]
    release["publish-github-release.yml"]
    ota["publish-ota.yml"]
    retry["publish-retry.yml"]
  end
  artifacts[("the run's artifacts")]
  releasepr -->|"ci-workflow ci.yml, dispatch-on-release cd-beta.yml"| prrelease
  releasepr -->|"pr-number, ref the release branch"| prnotes
  internal -->|"identifiers, environment-variables, secrets"| pinternal
  beta -->|"tag vX.Y.Z"| pbeta
  prod -->|"tag vX.Y.Z, action release, rollout, halt, resume or complete"| pprod
  listing -->|"direction push or pull, dry-run"| plisting
  hotfix -->|"channel and rollout from the dispatch, baseline-tag latest"| ota
  retryapp -->|"workflow cd-beta.yml, head-sha of the green internal run"| retry
  pinternal -->|"stage internal, reserve-tag, require-green ci.yml"| prepare
  pinternal -->|"version, build-number"| ios
  pinternal -->|"version, build-number"| android
  pinternal -->|"lane upload_internal, upload_huawei_internal, artifacts *"| lane
  pinternal -->|"create-prerelease vX.Y.Z-build.N, assets *"| release
  pinternal -->|"channel internal, baseline-tag vX.Y.Z-build.N"| ota
  pbeta -->|"release-tag vX.Y.Z"| prepare
  pbeta -->|"lane promote_beta, promote_huawei_beta"| lane
  pbeta -->|"promote vX.Y.Z, from-tag vX.Y.Z-build.N, delete-source"| release
  pbeta -->|"channel beta, baseline-tag vX.Y.Z"| ota
  pprod -->|"release-tag vX.Y.Z"| prepare
  pprod -->|"binaries, mobile, bundle, sbom at the tag"| security
  pprod -->|"lane release_production, upload_huawei, then phased, rollout or halt"| lane
  pprod -->|"latest vX.Y.Z, then append"| release
  pprod -->|"channel production, baseline-tag vX.Y.Z"| ota
  plisting -->|"lane pull_metadata or sync_metadata"| lane
  prepare -.->|"uploads build-info"| artifacts
  artifacts -.->|"build-info: build-info.json, store notes"| ios
  artifacts -.->|"build-info: build-info.json, store notes"| android
  ios -.->|"uploads ios-ipa, ios-dsym"| artifacts
  android -.->|"uploads android-aab, android-apk, android-mapping"| artifacts
  artifacts -.->|"merged into WORKFLOWS_ASSETS_DIR"| lane
  artifacts -.->|"attached as the release's assets, plus SHA256SUMS"| release
```

Nothing in the figure is a fixed order between the release workflows: each
pipeline holds its own `needs:` chain, and the three stages chain them
differently. In `publish-internal.yml` the store uploads run **before** the
pre-release: it needs the two builds and the two uploads, but its condition
(`!cancelled() && !failure()` and both builds `success`) asks only that the
builds passed, so a skipped upload does not skip it and a repository with
store uploads off still publishes every artifact. `publish-beta.yml` builds nothing at all: it promotes the binaries
the internal run already produced, then moves the release onto `vX.Y.Z` with
`mode: promote` and `from-tag` pointing at the build pre-release.
`publish-production.yml` runs its `security` job (`check-security.yml`) before
any store job, adds the staged-rollout lanes (`phased`, `rollout`, `halt`),
each its own `publish-store.yml` call on the same tag, and - left out of the
figure because it is not a release workflow - a `web` job calling
`build-web.yml` that deploys the Pages site for the same tag.
`publish-store-listing.yml` prepares nothing: it calls only
`publish-store.yml`, once per platform. Three callers never call a pipeline:
`cd-release.yml` calls `pr-release.yml` and `pr-store-notes.yml`,
`cd-ota-hotfix.yml` calls only `publish-ota.yml`, with `baseline-tag: latest`
unless the dispatch names one, and `cd-beta-retry.yml` calls only
`publish-retry.yml`, when an internal build goes green.

`build-prepare` is the only job that decides *what* the release is; every later
job is handed `version` / `build-number` and the `build-info` artifact rather
than recomputing them, so a re-run of a single stage can never disagree with
the stage before it.

### `build-prepare.yml`

Resolves the version and build number, computes both native fingerprints,
writes `build-info.json` and the store notes, and uploads them as the
`build-info` artifact.

| Input | Default | Meaning |
| --- | --- | --- |
| `repository`, `ref`, `working-directory`, `linux-runner`, `macos-runner`, `native-cache-version` | (as above) | The consumer checkout uses `fetch-depth: 0` — version resolution reads `v*` tags and counts first-parent commits, and both are empty in a shallow clone |
| `build-number-offset` | `1000` | Added to the first-parent commit count. Raise it, never lower it: App Store Connect and Play both permanently reject a build number that goes backwards |
| `native-stack` | `''` (detect) | `expo` or `bare`: which fingerprint the two `fingerprint-*` outputs and `build-info.json` carry — see [Expo or bare](#expo-or-bare) |
| `native-extra-globs` | `''` | Space-separated consumer-relative globs whose file contents join the **bare** stack's fingerprint, as they join the cache key in `test-e2e.yml` and `build-ios.yml`. The Expo fingerprint reads `fingerprint.config.js` instead |
| `store-notes-locales` | `''` | Locales handed to the [store notes](#store-notes) generator, and passed to it as `--locales`. **Store metadata locale names, not language codes** — App Store Connect and Play key their listings on the full form (`en-US`, `de-DE`, `pt-BR`); a bare `en` matches no listing. Empty lets the generator decide: one per locale directory under your `fastlane/metadata/ios` |
| `fastlane-directory` | `fastlane` | Where the store metadata lives, relative to `working-directory`: the generator reads the locales from its `metadata/ios` |
| `stage` | `internal` | Written to `build-info.json`'s `stage` |
| `release-body-file` | `''` | Consumer-relative file holding a release body; switches note generation to `--from-body` |
| `release-tag` | `''` | Existing release tag whose **body** becomes the store notes, fetched with `gh release view`. It also becomes the checked-out ref and the gated/stamped commit — see [Preparing from a release tag](#preparing-from-a-release-tag) |
| `environment-variables` | `{}` | Non-secret build environment — see [`environment-variables`](#environment-variables) |
| `require-green-workflow` | `''` | Workflow file name (e.g. `cd-internal.yml`) that must have concluded `success` for the **resolved target sha** (the `release-tag` commit when `release-tag` is set, else the checked-out commit) before preparing. Empty disables the gate. The gate step runs **before** `Setup` (so a red upstream fails before anything is installed), which means it uses the `gh` and `yq` from the runner image — true of GitHub-hosted `ubuntu-latest`, not necessarily of a self-hosted `linux-runner` |
| `reserve-tag` | `false` | Create the `v<version>-build.<n>` tag at the target sha **in Prepare, before the green gate**, while the commit is still the default branch tip; `publish-github-release.yml` then creates the release on the existing tag. GitHub refuses `GITHUB_TOKEN` a *new* tag on a commit whose `.github/workflows/*` differ from the tip ("create or update workflow without `workflows` permission", surfaced by the releases API as a bare 403) - and by the time a build's release is published a later merge may have touched a workflow. Needs **`contents: write`** on the calling job. A red gate deletes the tag this run reserved; a failure after the gate leaves it, so a re-run finds it at the same sha and reuses it rather than asking GitHub for a new tag it may refuse |
| `require-green-dispatch` | `false` | With `require-green-workflow`: when the gated workflow has **no** run for the target sha, or its newest run was **cancelled** or **failed**, dispatch it once at `release-tag` and wait for that run instead of failing. Self-healing for a release whose internal build was lost (concurrency-group eviction, a flaky runner): the beta no longer waits for a human to dispatch by hand. A dispatched run that also fails is fatal; `skipped` is never dispatched. Needs `release-tag` and **`actions: write`** on the calling job. A promotion that still gives up is what [`publish-retry.yml`](#publish-retryyml) re-runs
| `build-info-artifact` | `build-info` | Artifact name for `build-info.json`, `store-notes.json`, `store-notes.txt`, `release-notes.md` |

Outputs: `version`, `build-number`, `fingerprint-ios`, `fingerprint-android` (each stack's own
fingerprint, under the same names), `sha` (the commit
the release was prepared from). Secrets: `consumer-token`, `ANTHROPIC_API_KEY`
and `OPENAI_API_KEY` (all optional — the two API keys are only needed when the
[store notes](#store-notes) are drafted with an LLM; the provider, model and
base URL are non-secret and belong in `environment-variables`).

> **A caller of `build-prepare.yml` grants on the calling job what the inputs it
> sets use**, on top of `contents: read`; with `require-green-workflow`, as here,
> that is `actions: read`:
>
> ```yaml
>   prepare:
>     uses: blinkbitcoin/shared-workflows/.github/workflows/build-prepare.yml@3ec826bdaf20eaed38774915bd9924ca447c9538 # v0.34.0
>     permissions:
>       contents: read
>       actions: read
> ```
>
> The `prepare` job declares **no** job-level `permissions:`, and the workflow
> has no top-level block either (a block at either level replaces the caller's
> grant), so the job inherits the caller's. A caller grants `actions: read` when
> it sets `require-green-workflow` (for `gh run list` in that gate), `actions:
> write` when it sets `require-green-dispatch` (for `gh workflow run`), and
> `contents: write` when it sets `reserve-tag` (for the tag it creates). The
> contract's `caller-permissions` row checks each of these against the inputs a
> calling job passes. A static block
> cannot say "read, or write when asked", and a called job may never request
> more than the caller granted, so inheriting is what lets each caller grant
> exactly what it uses. A caller that grants too little fails in the gate step
> with a message naming the missing scope.

### `build-ios.yml`

Prebuild → pods → `fastlane ios build` → `fastlane ios verify`, on
`macos-runner`. The prebuild is the native stack's: `expo prebuild` for an Expo
app, a check of the committed `ios/` for a bare one.

| Input | Default | Meaning |
| --- | --- | --- |
| `repository`, `ref`, `working-directory`, `linux-runner`, `macos-runner`, `native-cache-version` | (as above) | `macos-runner` is the one that matters here |
| `native-extra-globs` | `''` | Extra globs folded into the native dependency hash (see [`docs/cache-keys.md`](cache-keys.md)) |
| `native-stack` | `''` (detect) | `expo` or `bare`: `expo prebuild`, or a check that the committed `ios/` is there and tracked — see [Expo or bare](#expo-or-bare) |
| `xcode-version` | `''` | Sets `DEVELOPER_DIR` to `/Applications/Xcode_<v>.app/Contents/Developer` and is folded into the Pods cache key; empty takes the pinned Xcode ([Platform versions](#platform-versions)) |
| `environment` | `''` | GitHub Environment gating the build (secrets + approvals); empty means none |
| `version` / `build-number` | **required** | `APP_VERSION` / `APP_BUILD_NUMBER`; wire them to `build-prepare`'s outputs |
| `stage` | `internal` | Passed through as `WORKFLOWS_STAGE` |
| `fastlane-directory` | `fastlane` | The directory holding the Fastfile and the store metadata, relative to `working-directory`. It may sit deeper (`mobile/fastlane`) but must be named `fastlane` or `.fastlane`, the only names fastlane finds — see [Expo or bare](#expo-or-bare) |
| `ios-bundle-id` / `ios-scheme` / `android-package` | **required** | `IOS_BUNDLE_ID` / `IOS_SCHEME` / `ANDROID_PACKAGE`. All three are required **on the iOS build too** — see [The five Fastfile contract variables](#the-five-fastfile-contract-variables) |
| `ios-signing-enabled` | `true` | Sign the build and export an `.ipa`. **Off** archives without signing instead:<br>it still compiles and still runs the verify gate, but needs no Apple account and produces no `.ipa`,<br>so the `ios-ipa` upload is skipped too. This is the state a repository is in before its certificates exist |
| `verify` | `true` | Run the `ios verify` lane after `build`. Works in either signing mode —<br>the lane verifies the `.app` inside the archive when there is no `.ipa`, with the signature check reported as `skip` |
| `build-info-artifact` | `build-info` | Artifact downloaded for `build-info.json` and the store notes |
| `ipa-artifact` / `dsym-artifact` | `ios-ipa` / `ios-dsym` | Upload names |
| `environment-variables` | `{}` | Non-secret build environment, published before prebuild — see [`environment-variables`](#environment-variables) |
| `app-env-file` | `.env` | Where the `APP_ENV_FILE` secret is written before prebuild, relative to `working-directory`, and removed after the build lane — see [The app's env file](#the-apps-env-file) |

No outputs. Secrets (all optional): `consumer-token`, `MATCH_PASSWORD`,
`MATCH_GIT_URL`, `MATCH_GIT_BASIC_AUTHORIZATION`, `ASC_KEY_ID`,
`ASC_ISSUER_ID`, `ASC_KEY_P8_BASE64`, `APP_ENV_FILE`.

The job's bound is 90 minutes, and the three steps that hang carry their own:
`Pod install` 10, `Fastlane ios build` 40 and `Fastlane ios verify` 10, about
twice the slowest normal run measured on the template. A hang fails as
`The action 'Pod install' has timed out after 10 minutes` (or the step it
was) rather than as a job cancelled at 90 macOS minutes. They are not inputs: a build that
legitimately needs longer is a change here, with the measurement.

### `build-android.yml`

Prebuild → `fastlane android build` → `fastlane android verify`, on
`linux-runner`. The prebuild is the native stack's, as in `build-ios.yml`.

| Input | Default | Meaning |
| --- | --- | --- |
| `repository`, `ref`, `working-directory`, `linux-runner`, `macos-runner`, `native-cache-version` | (as above) | — |
| `default-branch` | `refs/heads/main` | Fully qualified ref of the branch allowed to **write** the Gradle cache; every other ref reads it. Set it if your default branch is not `main`, or the cache is never written and every run pays a cold Gradle |
| `native-stack` | `''` (detect) | `expo` or `bare`: `expo prebuild`, or a check that the committed `android/` is there and tracked — see [Expo or bare](#expo-or-bare) |
| `environment` | `''` | GitHub Environment gating the build |
| `version` / `build-number` | **required** | `APP_VERSION` / `APP_BUILD_NUMBER` |
| `stage` | `internal` | `WORKFLOWS_STAGE` |
| `fastlane-directory` | `fastlane` | The directory holding the Fastfile and the store metadata, relative to `working-directory`. It may sit deeper (`mobile/fastlane`) but must be named `fastlane` or `.fastlane`, the only names fastlane finds — see [Expo or bare](#expo-or-bare) |
| `android-package` / `ios-bundle-id` / `ios-scheme` | **required** | `ANDROID_PACKAGE` / `IOS_BUNDLE_ID` / `IOS_SCHEME`. The two iOS ids are required **on the Android build too** — see [The five Fastfile contract variables](#the-five-fastfile-contract-variables) |
| `android-signing-enabled` | `true` | Sign with the upload keystore. **Off** falls back to the debug keystore,<br>which still produces the `.aab`, the universal `.apk` and the mapping file and needs no Play credentials.<br>Nothing signed that way can be uploaded to a store. The state a repository is in before its keystore exists |
| `verify` | `true` | Run the `android verify` lane after `build`. Works in either signing mode —<br>the signature check reports `skip` when `ANDROID_UPLOAD_CERT_SHA256` is unset |
| `build-info-artifact` | `build-info` | Artifact downloaded for `build-info.json` and the store notes |
| `aab-artifact` / `apk-artifact` / `mapping-artifact` | `android-aab` / `android-apk` / `android-mapping` | Upload names |
| `mapping-path` | `android/app/build/outputs/mapping/**/mapping.txt` | Consumer-relative glob for the mapping file. Override it when the consumer uses a non-default variant output directory — the upload is `if-no-files-found: warn`, so a wrong path yields a green build and permanently unreadable Play crash reports |
| `bundletool-version` | `1.18.3` | bundletool release downloaded before the lane runs (the `android build` lane derives the universal APK from the .aab with it, and no runner image ships it). Kept equal to `scripts/lib/versions.sh` by `scripts/self/check-version-pins.sh` |
| `bundletool-sha256` | `''` | Expected sha256 of the jar; empty skips verification. Google publishes no checksum file alongside the release, so pinning the bytes is opt-in |
| `environment-variables` | `{}` | Non-secret build environment, published before prebuild — see [`environment-variables`](#environment-variables). Put `ANDROID_UPLOAD_CERT_SHA256` here: the `android verify` lane forwards it to the package's `verify-android.sh` as `--cert-sha256`, which turns "the aab is signed" into "the aab is signed by the expected key" |
| `app-env-file` | `.env` | Where the `APP_ENV_FILE` secret is written before prebuild, relative to `working-directory`, and removed after the build lane — see [The app's env file](#the-apps-env-file) |

No outputs. Secrets (all optional): `consumer-token`,
`ANDROID_UPLOAD_KEYSTORE_BASE64`, `ANDROID_UPLOAD_KEYSTORE_PASSWORD`,
`ANDROID_UPLOAD_KEY_ALIAS`, `ANDROID_UPLOAD_KEY_PASSWORD`,
`PLAY_SERVICE_ACCOUNT_JSON`, `APP_ENV_FILE`. The apk and the mapping file upload with
`if: !cancelled()` — without the mapping, every Play crash report for that
build is permanently unreadable, so it must survive a failed `verify`.

The job's bound is 60 minutes; as on iOS, the two lanes carry their own,
`Fastlane android build` 40 and `Fastlane android verify` 10, so a stalled
Gradle build fails on its step's name.

### `publish-store.yml`

One lane, one job. This is what every post-build store action goes through:
uploads, promotions, staged rollouts, halts.

| Input | Default | Meaning |
| --- | --- | --- |
| `repository`, `ref`, `working-directory`, `linux-runner`, `macos-runner`, `native-cache-version` | (as above) | The lane job runs on `linux-runner`, or on `macos-runner` when `macos-enabled` is `true` |
| `platform` | (required) | `ios` or `android` |
| `lane` | (required) | The fastlane lane to run - fastlane's word for a named task in the consumer's `Fastfile`; it never appears in a run graph, where this job shows as `<caller job> / Store`.<br>`ios build\|verify\|upload_internal\|promote_beta\|release_production\|phased\|upload_symbols\|sync_metadata\|pull_metadata`, `android build\|verify\|upload_internal\|promote_beta\|release_production\|rollout\|halt\|sync_metadata\|pull_metadata\|upload_huawei_internal\|promote_huawei_beta\|upload_huawei` |
| `lane-arguments` | `''` | Space-separated fastlane `key:value` arguments (e.g. `percentage:0.1`) |
| `dry-run` | `false` | Run the lane without touching a store - see [Dry-running a lane](#dry-running-a-lane) |
| `macos-enabled` | `false` | Run the lane on `macos-runner`: an iOS lane that touches Xcode needs macOS; a store-API-only lane does not |
| `environment` | `''` | GitHub Environment gating the lane (this is where a production approval belongs) |
| `environment-variables` | `{}` | Flat JSON object published into the lane's environment - see [`environment-variables`](#environment-variables). **Configuration only**; credentials belong in `secrets:`. Here, and only here, a key may be lower-case, because it reaches a fastlane lane whose own option names are |
| `artifacts` | `''` | Artifact name or glob pattern downloaded (merged) into `$WORKFLOWS_ASSETS_DIR` before the lane runs. The lane step then runs with **`WORKFLOWS_OUTPUT_DIR` = `$WORKFLOWS_ASSETS_DIR`**: the lanes read the binaries they upload out of `WORKFLOWS_OUTPUT_DIR`, and this workflow builds nothing, so the downloaded `.ipa`/`.aab` are what it has to point at. (The two build workflows leave `WORKFLOWS_OUTPUT_DIR` alone — there it is where the lane *writes*.) |
| `release-assets` | `''` | Glob of assets downloaded from the `release-tag` release into the same `$WORKFLOWS_ASSETS_DIR`, after `artifacts`. For a lane whose binary is not in this run: a promotion stage builds nothing, and `download-artifact` only sees the current run. A store with no promote endpoint (Huawei AppGallery) re-uploads the bundle on every stage, and this hands it the exact bytes the release carries, e.g. `release-assets: '*.aab'`. No matching asset is fatal |
| `release-tag` | `''` | The release `release-assets` come from; required when `release-assets` is set |
| `version` / `build-number` | **required** | `APP_VERSION` / `APP_BUILD_NUMBER` |
| `ios-bundle-id` / `ios-scheme` / `android-package` | **required** | All three on every lane, both platforms — see [The five Fastfile contract variables](#the-five-fastfile-contract-variables) |
| `fastlane-directory` | `fastlane` | The directory holding the Fastfile and the store metadata, relative to `working-directory`. It may sit deeper (`mobile/fastlane`) but must be named `fastlane` or `.fastlane`, the only names fastlane finds — see [Expo or bare](#expo-or-bare) |
| `ruby-enabled` | `true` | Install Ruby (leave on unless the consumer has no Gemfile) |
| `timeout-minutes` | `45` | Raise it for a lane that waits on App Store Connect processing |

No outputs. Secrets (all optional): `consumer-token`; the iOS signing and
App Store Connect set, `MATCH_PASSWORD`, `MATCH_GIT_URL`,
`MATCH_GIT_BASIC_AUTHORIZATION`, `ASC_KEY_ID`, `ASC_ISSUER_ID`,
`ASC_KEY_P8_BASE64`; the Android set, `ANDROID_UPLOAD_KEYSTORE_BASE64`,
`ANDROID_UPLOAD_KEYSTORE_PASSWORD`, `ANDROID_UPLOAD_KEY_ALIAS`,
`ANDROID_UPLOAD_KEY_PASSWORD`, `PLAY_SERVICE_ACCOUNT_JSON`; `HUAWEI_CLIENT_ID`
and `HUAWEI_CLIENT_SECRET`; and the App Review set —
`APP_REVIEW_EMAIL`, `APP_REVIEW_FIRST_NAME`,
`APP_REVIEW_LAST_NAME`, `APP_REVIEW_PHONE`,
`APP_REVIEW_DEMO_USER`, `APP_REVIEW_DEMO_PASSWORD`, `APP_REVIEW_NOTES`. Those
seven are **secrets, not `environment-variables` values**: a reviewer demo
login is a real credential, and that input is printed to the log.
`APP_ENV_FILE`, which the two build workflows take, is not among them: a
binary is already built when this workflow runs, and passing a secret it does
not declare makes GitHub reject the caller.
`HUAWEI_CLIENT_ID` and `HUAWEI_CLIENT_SECRET` are the AppGallery Connect API
client the template's `android upload_huawei` lane reads; the numeric
`HUAWEI_APP_ID` is configuration and travels in `environment-variables`.

Their names are a contract — the package's lanes
(`packages/app-tooling/fastlane/lanes/shared.rb`) read them straight out of
`ENV` — so a rename on either side silently stops populating the App Store
review form: `deliver` and `pilot` just receive fewer keys, with no error.
`test/workflow-shape.bats` therefore derives the expected names from that file
and compares the two sets in both directions, so a rename on either side fails
here instead of in a store submission.

**Inside the job.** Ten steps, in this order; the labels are what each step
hands the next. The two downloads run only when `artifacts` or
`release-assets` names something.

```mermaid
flowchart TD
  consumer["Checkout consumer"]
  shared["Checkout shared-workflows"]
  require["Check the lane inputs<br/>require-inputs.sh"]
  envpub["Publish the release output directories<br/>env-publish.sh"]
  setup["Setup composite action"]
  download["Download artifacts"]
  releaseassets["Download release assets<br/>release-assets-fetch.sh"]
  envjson["Publish environment-variables<br/>env-json.sh"]
  decode["Decode secrets<br/>decode-secrets.sh"]
  fastlane["Fastlane lane<br/>fastlane.sh PLATFORM LANE"]
  fastfile["the consumer's Fastfile"]
  assets[("WORKFLOWS_ASSETS_DIR")]
  secretsdir[("RUNNER_TEMP/secrets, mode 700")]
  consumer -->|"the app's working tree at ref"| shared
  shared -->|"this repo at job.workflow_sha, under .workflows/"| require
  require -->|"APP_VERSION, APP_BUILD_NUMBER, IOS_BUNDLE_ID, IOS_SCHEME, ANDROID_PACKAGE all set"| envpub
  envpub -->|"WORKFLOWS_OUT and the four output directories, into GITHUB_ENV"| setup
  setup -->|"mise tools but the security scanners, Ruby from setup-ruby with bundler-cache when ruby is true (mise skips its own), WORKFLOWS_DIR"| download
  download -->|"pattern from artifacts, merge-multiple, one flat directory"| assets
  download --> releaseassets
  releaseassets -->|"the named assets of release-tag"| assets
  releaseassets --> envjson
  envjson -->|"validated environment-variables keys, into GITHUB_ENV"| decode
  decode -->|"upload.keystore, play-service-account.json, asc-key.p8, each mode 600"| secretsdir
  decode -->|"ANDROID_UPLOAD_KEYSTORE_PATH, PLAY_SERVICE_ACCOUNT_JSON_PATH, ASC_KEY_P8_PATH"| fastlane
  assets -->|"WORKFLOWS_OUTPUT_DIR, BUILD_INFO_FILE, STORE_NOTES_FILE, STORE_NOTES_JSON point here"| fastlane
  fastlane -->|"bundle exec fastlane PLATFORM LANE, plus lane-arguments"| fastfile
```

Three details in there are the ones that bite. The shared checkout is pinned to
`job.workflow_sha`, so every script the job runs comes from the same commit as
the workflow file — a job can never straddle two versions of this repo.
`merge-multiple: true` is what keeps `$WORKFLOWS_ASSETS_DIR/<scheme>.ipa` at a
stable path no matter which artifact carried it, because a lane is given file
paths and not artifact names. And `decode-secrets.sh` never passes a decoded
secret onward as a value: it writes a `600` file under the runner's temporary
directory and publishes only that file's path, which is why
`ASC_KEY_P8_BASE64` is *also* handed to the lane step directly (the lanes read
the base64 key content, so a path alone would make the Fastfile's `ENV.fetch`
raise).

**Your lane gets no git credential.** Every checkout in this job, and in
`build-ios.yml` and `build-android.yml`, sets `persist-credentials: false`, so
the job token is never left where git in the checkout can find it, beside the
decoded signing keys. A lane of yours that pushes, tags or fetches over the checkout's remote fails
with an authentication error; give that step its own token instead, as
`match` already does with `MATCH_GIT_BASIC_AUTHORIZATION`.

#### Dry-running a lane

`dry-run: true` sets `DRY_RUN=1` for the "Fastlane lane" step. That variable is
not this workflow's own invention: the package's `store_action` (`fastlane/lanes/shared.rb`)
helper already wraps every `deliver`/`pilot`/`supply`/AppGallery call a lane
makes, and under `DRY_RUN=1` it logs the call and returns canned data instead
of making it - `phased` and the `pull_metadata` lanes check the same variable
directly, for the one or two calls (Spaceship, `deliver`/`supply` commands)
that sit outside `store_action`. So a dry run walks the *same* lane a real
release does - credentials resolved, arguments built, metadata validated,
store notes computed - and stops only at the network call to App Store
Connect or Play.

This is also the variable `publish-store-listing.yml` already
forwards through `environment-variables`'s `DRY_RUN` key (that pipeline's own `dry-run`
input defaults to `true`, so a listing sync is a dry run unless
someone opts out). The two are OR'd in the Fastlane lane step's env
(`(inputs.dry-run || env.DRY_RUN == '1') && '1' || '0'`), not one replacing the
other: this input's default of `false` leaves an environment-variables-supplied `DRY_RUN`
alone, so `publish-store-listing.yml` keeps dry-running by default exactly as it did
before this input existed, and a caller may now set either the input or
`environment-variables`'s key - whichever reads better at the call site - and get the same
result.

### `publish-github-release.yml`

Creates or moves a GitHub release and attaches the fixed asset set.

| Input | Default | Meaning |
| --- | --- | --- |
| `repository`, `ref`, `working-directory`, `linux-runner`, `macos-runner`, `native-cache-version` | (as above) | This workflow never checks the consumer out, so only `repository` and `linux-runner` do anything |
| `mode` | (required) | `create-prerelease`, `promote`, `latest` or `append` |
| `release-tag` | (required) | Release tag to create or move |
| `sha` | `''` | Commit the tag points at. **Creation only**: once the tag exists GitHub ignores a release's target commit, so a re-run after a force-push updates the release but leaves the tag where it was |
| `title` | `''` | Release title; empty keeps GitHub's default (the tag) |
| `release-notes-artifact` | `build-info` | Artifact carrying the release notes file |
| `release-notes-file` | `release-notes.md` | File inside that artifact used as the release body (or, in `append` mode, as the appended section) |
| `release-notes-text` | `''` | The release notes as text instead, winning over `release-notes-file`: for a caller whose section is a line it composes from its own inputs, such as a production stage, which would otherwise need a job of its own to upload that line as an artifact. `release-notes-artifact` is ignored for the release notes when this is set |
| `assets-artifacts` | `''` | Artifact name or glob pattern whose files are attached |
| `body-note` | `''` | Text placed at the top of the release body as a Markdown note admonition, at creation time. For a fact the notes cannot know — that store uploads were off and this build never reached a store, say. With no notes file of its own it is prepended to gh's generated notes rather than replacing them |
| `append-title` | `Update` | Heading for the section added in `append` mode |
| `from-tag` | `''` | `promote` only: pre-release tag (e.g. `v1.2.3-build.42`) whose assets are downloaded and re-uploaded to `release-tag`, so the promoted release ships **the exact binaries that were tested** rather than a rebuild. `SHA256SUMS` is regenerated over the merged set. An Android build signed for development is [left out](#a-development-build-stays-off-a-release) |
| `delete-source` | `false` | `promote` only: delete the `from-tag` pre-release **and its tag** (`gh release delete --cleanup-tag`) — after the upload succeeded, never before, so a failed upload cannot leave the binaries nowhere. A re-run whose source is already gone continues instead of failing. Kept anyway when its Android build was [left out](#a-development-build-stays-off-a-release) of the release |

Outputs: `url`. Secrets: `RELEASE_TAGGER_APP_ID`,
`RELEASE_TAGGER_APP_PRIVATE_KEY` (both optional). When they are set the job
mints a GitHub App token with `actions/create-github-app-token@v3`; otherwise
it uses the caller's `GITHUB_TOKEN`. **That choice is not cosmetic**: a release
created with `GITHUB_TOKEN` does not trigger other workflows, so a downstream
`release: published` caller (e.g. `build-web.yml`'s Pages deploy) never fires. The
job declares `permissions: contents: write`, which the calling job must grant.

Assets attached in every mode, when present in the downloaded directory:
`build-info.json`, `store-notes.json`, `store-notes.txt`, `release-notes.md`, `*.ipa`,
`*.aab`, `*.apk`, `*.dSYM.zip`, `dsyms.zip`, `mapping.txt`, plus a freshly
computed `SHA256SUMS`. The list is fixed on purpose — a release whose asset set
varies run to run cannot be verified by a downstream script. The one exception
is `promote` and `latest` with an Android build
[signed for development](#a-development-build-stays-off-a-release).

### `publish-ota.yml`

Fingerprint gate → publish (`eoas` exports, then uploads) → manifest smoke check.

| Input | Default | Meaning |
| --- | --- | --- |
| `repository`, `ref`, `working-directory`, `linux-runner`, `macos-runner`, `native-cache-version` | (as above) | `ref` is the commit whose JS becomes the update |
| `ota-enabled` | `false` | Master switch; `false` skips the whole job. OTA is opt-in per consumer because an update reaches every installed app immediately and cannot be recalled |
| `channel` | (required) | Update channel/branch (`internal`, `beta`, `production`, …) |
| `rollout` | `100` | Rollout percentage, 1–100. `100` is every device: `eoas` gets no `--rollout-percentage`, which is how it spells a full rollout. 1–99 is a staged rollout. Anything else fails the publish, `0` included: `eoas` 3 takes 1–99 only |
| `environment` | `''` | GitHub Environment gating the publish |
| `ota-cli-version` | `3.2.8` | Exact `eoas` version, the one this release pins (`OTA_CLI_VERSION` in `packages/app-tooling/versions.json`); pass one only to override it. Never pass it empty: `scripts/ota/publish.sh` refuses to run unpinned |
| `baseline-tag` | `''` | **Required whenever `ota-enabled` is true.** Release tag whose `build-info.json` asset is the fingerprint baseline for this channel — see [The OTA fingerprint gate](#the-ota-fingerprint-gate). `latest` is the newest published release that is neither a draft nor a pre-release: the store build a hotfix lands on |
| `manifest-url` | `''` | Manifest URL fetched after publishing as a smoke check; empty skips it. A request that gets no answer or a 5xx is made again, three times in all, 5 seconds apart; any other status is final. It sends the `expo-app-id` header from `EXPO_APP_ID` (pass it in `environment-variables`). A 200 passes only with a manifest part for the runtime version and platform asked for, and, at a `rollout` of 100, for the update id `eoas` just published; a `noUpdateAvailable` directive, which a protocol 1 server answers with a 200, fails it |
| `environment-variables` | `{}` | Non-secret environment published before the fingerprint gate and the publish — see [`environment-variables`](#environment-variables). Pass the build's own (`OTA_ENABLED`, `EXPO_UPDATES_URL`, `EXPO_APP_ID`, `APP_VARIANT`, the `EXPO_PUBLIC_*` values): the Expo config is fingerprinted, so the gate and `eoas`'s runtime version must resolve the configuration `build-prepare.yml` fingerprinted the store build with, and `eoas` reads `updates.url` and the `expo-app-id` request header from it. The three pipelines forward their own |
| `runtime-version` | `''` | Sent as the `expo-runtime-version` header in that check, for every platform. Empty takes each platform's own fingerprint from the baseline (iOS and Android are each checked): the gate only lets an update through when this commit fingerprints the same, and that fingerprint is the runtime version the update is served under. A baseline with no fingerprint for a platform fails the check, naming it, unless the publish skipped that platform |

No outputs. Secrets: `consumer-token`, `OTA_PUBLISH_TOKEN` (both optional).

`eoas` runs `expo export` itself, inside the publish and after the fingerprint
gate: it has no flag to publish an export made beforehand. Its output directory
(`$WORKFLOWS_OTA_DIR`) is uploaded as the `ota-export-<channel>` artifact (90
days, `!cancelled()`), **source maps included**: an OTA update is the one build
whose crash reports cannot be symbolicated from a store-side dSYM or mapping
file, so those maps are the only way to read a stack trace from it and they die
with the runner otherwise.

`scripts/ota/publish.sh` calls `npx eoas@<ota-cli-version> publish --branch
CHANNEL --nonInteractive --disableRepositoryCheck --outputDir <relative path>
--packageRunner "pnpm exec" --emitMetadata`, adding `--rollout-percentage N`
only for a rollout of 1–99, with `OTA_PUBLISH_TOKEN` exported to the CLI as
`EXPO_TOKEN`. [docs/ota.md](ota.md#the-eoas-call) says why each flag is there.

### `pr-release.yml`

Keeps release-please's release PR open (one per package with
`separate-pull-requests`), starts the caller's CI on each, and once a release is
cut starts the caller's follow-on workflows at its tag.

Both starts exist because of one GitHub rule: nothing that `GITHUB_TOKEN`
created starts a workflow. A release PR opened with it gets a `pull_request`
run that never has a job and is marked failed when the PR merges, and nothing
listening for `release: published` runs at all. `workflow_dispatch` is the one
exemption, so the caller's CI is started on each release PR branch, and the
follow-ons at the tag, by name. With the optional App secrets release-please
acts as the App instead, and the PR's own run is a real one; the dispatch still
happens, so that run is doubled, not replaced.

| Input | Default | Meaning |
| --- | --- | --- |
| `repository`, `ref`, `working-directory`, `linux-runner`, `macos-runner`, `native-cache-version` | (as above) | Carried for consistency: release-please acts on the caller's repository through the API, and no consumer is checked out |
| `configuration-file` | `release-please-config.json` | release-please's configuration, manifest mode. Release type, package names and changelog sections belong in it; the workflow passes nothing else, because an inline setting makes the action ignore the file |
| `manifest-file` | `.release-please-manifest.json` | release-please's manifest |
| `create-releases` | `true` | Tag and release a merged release PR. `false` only keeps the release PRs up to date, for a caller that releases them itself; the release outputs are then empty |
| `ci-workflow` | `ci.yml` | The caller's CI workflow file, started on each release PR branch the push created or updated; it needs a `workflow_dispatch` trigger. Empty starts none |
| `dispatch-on-release` | `''` | Workflows started at the new tag, one per line: `workflow.yml key=value ...`, with `{tag}` in a value replaced by the tag. Blank lines and lines starting with `#` are skipped, so marker comments can sit in the list. A malformed line fails before anything starts |

Outputs: `release-created` (`'true'` when the root package released),
`release-tag`, `paths-released` (a JSON array of the package paths released, for a
repository with several), `pr-number` and `pr-branch` (the root package's
release PR, when the push created or updated one). Secrets, all optional:
`RELEASE_TAGGER_APP_ID` and `RELEASE_TAGGER_APP_PRIVATE_KEY` (release-please as
the App, the same App `publish-github-release.yml` uses), and
`RELEASE_PLEASE_TOKEN` (used when there is no App; the caller's `github.token`
otherwise).

The caller triggers it on `push` to the default branch, owns the concurrency
(keep it out of any store queue: nothing here touches a store, and a shared
group would leave the release PR stale for the length of a build), and grants
the job's three writes:

```yaml
# .github/workflows/cd-release.yml
name: CD / Release
on:
  push:
    branches: [main]
  workflow_dispatch:
permissions:
  contents: read
concurrency:
  group: release-please-${{ github.ref }}
  cancel-in-progress: false
jobs:
  release-please:
    name: Release
    uses: blinkbitcoin/shared-workflows/.github/workflows/pr-release.yml@3ec826bdaf20eaed38774915bd9924ca447c9538 # v0.34.0
    permissions:
      contents: write
      pull-requests: write
      actions: write # required: the CI and follow-on dispatches
    with:
      dispatch-on-release: |
        cd-beta.yml tag={tag}
  store-notes:
    name: Store notes
    needs: release-please
    if: ${{ needs.release-please.outputs.pr-number != '' }}
    uses: blinkbitcoin/shared-workflows/.github/workflows/pr-store-notes.yml@3ec826bdaf20eaed38774915bd9924ca447c9538 # v0.34.0
    permissions:
      contents: read
      pull-requests: write
    with:
      pr-number: ${{ needs.release-please.outputs.pr-number }}
      ref: ${{ needs.release-please.outputs.pr-branch }}
```

The internal build of the release commit runs before its tag exists, so
`build-prepare.yml` reads the version from the commit's
`chore(main): release X.Y.Z` subject. A squash or rebase merge puts the PR
title there; a merge commit works too, through its second parent.

### `pr-store-notes.yml`

Drafts the store notes into a release-please PR body, once, for a
human to review with the version bump. The section it writes is what the
release lanes later ship: release-please builds the GitHub release body from
the text between the two `---` lines of the merged PR body, and
`build-prepare.yml` with `release-tag` reads the `## Store notes` section of
that body back verbatim (`gen-store-notes --body-section`), so beta and production
never regenerate what was reviewed.

| Input | Default | Meaning |
| --- | --- | --- |
| `repository`, `ref`, `working-directory`, `linux-runner`, `macos-runner`, `native-cache-version` | (as above) | Pass the release PR's head branch as `ref`, so the app's prompt addendum (`store-notes.prompt.md`) is the one under release. `macos-runner` and `native-cache-version` are unused here |
| `pr-number` | `''` | The release PR whose body receives the section: release-please's `pr` output, parsed in the caller's shell (`jq -r '.number // empty'`), never with `fromJSON()` in a step `env:` - the runner validates that even when the step's `if` is false, and the output is empty on a push that opens no PR. Required, except in a dry run with `body-file` |
| `dry-run` | `false` | Generate the section and edit no PR: the body a real run would write, and whether it would edit at all, go to the job summary. See [Dry-running the store notes](#dry-running-the-store-notes) |
| `body-file` | `''` | Path, relative to `working-directory`, of a release-please-shaped PR body to generate from instead of fetching the PR's. With `dry-run` the job needs no PR and calls no `gh`; without it, and with a `pr-number`, the edit writes this file's body plus the section to that PR |
| `section-title` | `Store notes` | Heading of the block. Must equal the `append-title` the release workflows use for the same section, so a later `publish-github-release.yml` `append` replaces the block in place |
| `store-notes-locales` | `''` | Locales handed to the [store notes](#store-notes) generator; store metadata locale names, not language codes. Empty lets the generator decide |
| `fastlane-directory` | `fastlane` | Where the store metadata lives, relative to `working-directory`: the generator reads the locales from its `metadata/ios` |
| `environment-variables` | `{}` | Non-secret environment for the generator: `STORE_NOTES_LLM_PROVIDER`, `STORE_NOTES_LLM_MODEL`, `STORE_NOTES_LLM_EFFORT`,<br>`STORE_NOTES_LLM_EXTRA_PARAMS`, `OPENAI_BASE_URL`, `STORE_NOTES_INCLUDE_CHANGELOG` - see [`environment-variables`](#environment-variables) |

Output: `section`, the rendered section as a multi-line string - the begin
marker, `## <section-title>`, a blank line, the notes, the end marker. It is
set in both modes, and also when the body was already current and nothing was
edited. Secrets: `consumer-token`, `ANTHROPIC_API_KEY` and
`OPENAI_API_KEY` (all optional; the two keys only matter when the notes are
drafted with an LLM, and without one the section is the generator's
deterministic notes). The job declares
`permissions: contents: read, pull-requests: write`, which the calling job
must grant - in a dry run too, which writes nothing with it: a dry run asks
for exactly what the real call asks for, so it fails where an under-granting
caller would.

The block is marker-delimited (`<!-- workflows:append:Store notes -->` …
`<!-- /workflows:append:Store notes -->`) and byte-identical to what
`publish-github-release.yml`'s `append` mode writes: both come from
`scripts/lib/body-section.sh`. It sits before the closing `---` of the PR
body, after the changelog, and a body without such a rule gets it appended.
Every run strips its own previous block before generating, so a stale draft
never feeds the next one, and a run whose result equals the current body edits
nothing. "Equals" ignores runs of blank lines and trailing ones: `gh pr view`
reads a stored body back with an extra newline, and compared raw that alone
made every run edit the PR. The generated text is refused - the job fails - if
it carries a line of dashes or an HTML tag, since either would change how
release-please splits the body.

Two consequences a caller signs up for:

- **Every push to `main` now rewrites the release PR.** release-please skips
  its update only when the regenerated body equals the existing one, and a
  body carrying this block always differs. A caller that also dispatches CI on
  the release PR will see that CI run on every push too.
- **A hand edit to the section survives only until the next push to `main`.**
  Edit the app's `store-notes.prompt.md` instead (the next push regenerates), or edit the
  GitHub release body after merging and before the beta run's Prepare reads it.

The template's `cd-release.yml` calls it as a second job:

```yaml
  store-notes:
    name: Store notes
    needs: release-please
    if: ${{ needs.release-please.outputs.pr-number != '' }}
    uses: blinkbitcoin/shared-workflows/.github/workflows/pr-store-notes.yml@3ec826bdaf20eaed38774915bd9924ca447c9538 # v0.34.0
    permissions:
      contents: read
      pull-requests: write
    with:
      pr-number: ${{ needs.release-please.outputs.pr-number }}
      ref: ${{ needs.release-please.outputs.pr-branch }}
      environment-variables: >-
        {"STORE_NOTES_INCLUDE_CHANGELOG":"${{ vars.STORE_NOTES_INCLUDE_CHANGELOG }}",
         "STORE_NOTES_LLM_PROVIDER":"${{ vars.STORE_NOTES_LLM_PROVIDER }}",
         "STORE_NOTES_LLM_MODEL":"${{ vars.STORE_NOTES_LLM_MODEL }}",
         "OPENAI_BASE_URL":"${{ vars.OPENAI_BASE_URL }}"}
    secrets:
      ANTHROPIC_API_KEY: ${{ secrets.ANTHROPIC_API_KEY }}
      OPENAI_API_KEY: ${{ secrets.OPENAI_API_KEY }}
```

where the first job exposes `pr-number` and `pr-branch` from release-please's
`pr` output, parsed in the shell. Nothing downstream waits on this job: the
beta and web dispatches live in the first job, so a red `Store notes` job never
withholds a release, and `gh run rerun --failed` re-drafts the section.

#### Dry-running the store notes

A release PR exists only between a release-please push and its merge, so
without a dry run this workflow is first executed by the push that needs it.
`dry-run: true` with `body-file` runs the whole job - checkout at `ref`, the
setup action, `environment-variables`, the [store notes](#store-notes) generator and the
checks on what it produced - against a release-please-shaped body, then stops
before the edit:

- no PR is needed and `gh` is never called, so no token beyond the checkout's
  is used and a pull request from a fork runs it too;
- the body a real run would write, and whether a real run would edit at all,
  go to the job summary and the log;
- the `section` output carries the rendered block, for a later job to check;
- a generator that fails, or notes carrying a line of dashes or an HTML tag,
  fail the job exactly as they would on the release PR.

A consumer dry-runs it on its own pull requests with one more job in its CI
caller. The body file is release-please-shaped - a changelog entry, optionally
between the two `---` lines of a PR body; one without the rules gets the
section appended. It is read relative to `working-directory`, so a body of
your own works, and so does the one this repository keeps beside the generator,
from the `.workflows` checkout at your pin:

```yaml
  store-notes-dry-run:
    name: Store notes dry run
    uses: blinkbitcoin/shared-workflows/.github/workflows/pr-store-notes.yml@3ec826bdaf20eaed38774915bd9924ca447c9538 # v0.34.0
    permissions:
      contents: read
      pull-requests: write
    with:
      dry-run: true
      body-file: .workflows/packages/app-tooling/fixtures/store-notes/release-body.md
```

A job that `needs: store-notes-dry-run` can then hold
`needs.store-notes-dry-run.outputs.section` to what a release PR must carry:
not empty, the begin marker as its first line and the end marker as its last.
Pass no secrets there unless the dry run should spend LLM tokens on every
pull request; without a key the generator drafts without the LLM pass. This
repository runs the same dry run against the template's `main`, with that
fixture, on every one of its own pull requests and before `v0` moves
(`self-store-notes.yml`). With a `working-directory` other than `.`, the
`.workflows` checkout is one level further up for each directory in it
(`../.workflows/...`).

### `publish-retry.yml`

The second line behind `build-prepare.yml`'s green gate. The gate waits for the
gated build and, with `require-green-dispatch`, starts a missing or red one
once. What it cannot fix is a promotion that gave up: one that timed out
waiting (`WORKFLOWS_GREEN_TIMEOUT_MINUTES`, 45 by default, against a build that
queued behind another), or whose dispatched build also failed and was re-run
green by hand. release-please starts the beta promotion exactly once, so such a
run stays failed with nothing to start it again.

This workflow re-runs it. The caller listens for its build workflow to
complete, and when it concluded `success`, this finds a concluded,
unsuccessful run of the promotion workflow for the build's head commit and
re-runs only its failed jobs (`gh run rerun --failed`), so nothing that already
succeeded runs twice. `cancelled` and `timed_out` runs count as blocked too.

| Input | Default | Meaning |
| --- | --- | --- |
| `repository`, `ref`, `working-directory`, `linux-runner`, `macos-runner`, `native-cache-version` | (as above) | `repository` names the repository whose runs are listed and re-run; the rest are carried for consistency, since the job checks out no consumer |
| `workflow` | (required) | The promotion's workflow file in the caller's repository, e.g. `cd-beta.yml` |
| `head-sha` | (required) | The commit whose promotion to retry: `github.event.workflow_run.head_sha` in the listener |

No outputs and no secrets. A matching run is found by that commit exactly: a
promotion dispatched at the release tag has the release commit as its head, and
so does the build of it. If another commit reached the build's branch in
between, nothing matches and the job does nothing, on purpose: matching more
loosely risks re-running a promotion of a different release.

The trigger has to live in the caller, and `workflow_run` matches the build
workflow's **display name**, not its file name: a rename of the build's
`name:` silently stops the listener.

```yaml
# .github/workflows/cd-beta-retry.yml
name: CD / Beta Retry
on:
  workflow_run:
    workflows: [CD / Internal]
    types: [completed]
    branches: [main]
permissions:
  contents: read
concurrency:
  group: release-retry-${{ github.event.workflow_run.head_sha }}
  cancel-in-progress: false
jobs:
  retry:
    name: Retry Beta
    if: ${{ github.event.workflow_run.conclusion == 'success' }}
    uses: blinkbitcoin/shared-workflows/.github/workflows/publish-retry.yml@3ec826bdaf20eaed38774915bd9924ca447c9538 # v0.34.0
    permissions:
      contents: read
      actions: write # required: gh run rerun
    with:
      workflow: cd-beta.yml
      head-sha: ${{ github.event.workflow_run.head_sha }}
```

Keep its concurrency group per commit and out of the store queue: this has to
run promptly once the build goes green, and it calls no store.

### `environment-variables`

`build-prepare.yml`, `build-ios.yml`, `build-android.yml`, `test-e2e.yml`,
`check-security.yml`, `publish-store.yml`, `publish-ota.yml`,
`pr-store-notes.yml` and the three pipelines `publish-internal.yml`, `publish-beta.yml` and
`publish-production.yml` (which pass it on to the workflows they call) take an
`environment-variables` input: a flat JSON object of **non-secret**
environment variables, published to `$GITHUB_ENV` before prebuild, the lanes and
the consumer scripts run. It is the only way a caller can get a value into those
places — nothing else in the family forwards arbitrary environment.

```yaml
    with:
      environment-variables: >-
        {"OTA_ENABLED":"true",
         "EXPO_UPDATES_URL":"https://updates.example.com/api/manifest",
         "EXPO_PUBLIC_API_URL":"https://api.example.com",
         "ANDROID_UPLOAD_CERT_SHA256":"AA:BB:...",
         "STORE_NOTES_INCLUDE_CHANGELOG":"true",
         "STORE_NOTES_LLM_PROVIDER":"anthropic",
         "STORE_NOTES_LLM_MODEL":"claude-sonnet-4-5"}
```

Rules, enforced by `scripts/lib/build-env.sh`:

- Keys must match `^[A-Z][A-Z0-9_]*$`; values must be scalars (a JSON boolean or
  number is coerced to its string form).
- **A key that reads as a credential is refused**, not published: anything
  ending in `_KEY`, `_TOKEN`, `_PASSWORD`, `_PASSPHRASE`, `_SECRET`,
  `_CREDENTIAL(S)`, plus a short list of known credential names. `environment-variables` is a
  workflow *input*: GitHub does not mask it, it appears in the run's parameters,
  and anyone who can see the run can read it. Refusing loudly is the difference
  between noticing immediately and leaking quietly.
- **A key owned by the family or by the runner is refused**: anything matching
  `WORKFLOWS_*`, `GITHUB_*`, `RUNNER_*`, `ACTIONS_*`, `LD_*`, `DYLD_*`, plus `PATH`,
  `HOME` and `NODE_OPTIONS`. `environment-variables` is published *before* the fingerprint
  step, so `{"WORKFLOWS_FINGERPRINT_IOS":"…"}` would hand the OTA fingerprint gate a
  caller-supplied constant to compare its baseline against, and
  `WORKFLOWS_ASSETS_DIR` / `WORKFLOWS_RELEASE_META_DIR` would repoint the artifact paths
  mid-job. Use the dedicated input instead.
- **A value may contain anything but a NUL character, newlines included.** A
  NUL (`\u0000`) is refused: the validator hands each pair to the shell
  NUL-separated, so a NUL inside a value would start a pair of the caller's
  choosing (`PATH`, `WORKFLOWS_FINGERPRINT_IOS`) past every rule above. Values reach
  `$GITHUB_ENV` through the heredoc delimiter form (`KEY<<__workflows_eof_…`), never
  as a bare `KEY=value` line — a value carrying a newline would otherwise write
  a second line that the runner reads as *another* variable (`PATH=/evil` on the
  second line of an innocent-looking repo variable), in a job that also holds
  signing credentials.
- Only key names are logged, never values.

The same rules apply to `publish-store.yml`'s `environment-variables` input
(`scripts/release/env-json.sh`), except that its keys may be lower-case: they
reach a fastlane lane, whose own option names (`track`, `lane`) are lower-case.

"The same rules" is now one implementation rather than a promise:
`packages/app-tooling/src/lib/env-validate.mts` is called by both, and the case difference above
is the only thing it parameterises. It used to be a promise, and the two had
drifted — `environment-variables` had no credential-name refusal at all, so a key like
`SENTRY_AUTH_TOKEN` was published into `$GITHUB_ENV` from an input GitHub does
not mask. Keys are upper-cased before the credential and reserved-name rules are
applied, so `sentry_auth_token` is refused exactly as `SENTRY_AUTH_TOKEN` is.

The [contract check](#the-contract-check) applies the same validator to every
`environment-variables` value your callers write out (a block or a quoted
literal), before anything runs: each `${{ toJSON(...) }}` is rendered as a JSON
string and every other expression as a bare word. So an unquoted
`"A":${{ vars.A }}`, a quoted `"${{ toJSON(vars.A) }}"` (which would arrive
double-encoded), a trailing comma or a credential-shaped key is reported on the
pull request that adds it, not by the release that would have failed on it.

So `STORE_NOTES_LLM_PROVIDER` / `STORE_NOTES_LLM_MODEL` /
`STORE_NOTES_LLM_EFFORT` / `STORE_NOTES_LLM_EXTRA_PARAMS` /
`OPENAI_BASE_URL` / `STORE_NOTES_INCLUDE_CHANGELOG` go in `environment-variables`, while
`ANTHROPIC_API_KEY` / `OPENAI_API_KEY` are declared secrets on
`build-prepare.yml` and `pr-store-notes.yml`.

### The app's env file

A value the app needs at build time that must stay out of the repository, such
as an API key react-native-config compiles in, goes in the `APP_ENV_FILE`
secret: the whole text of the app's env file, `NAME=value` lines, pasted as it
is. `build-ios.yml`, `build-android.yml` and `publish-internal.yml` (which
passes it to both) take it, with the `app-env-file` input, the path to write it
to, relative to `working-directory` and `.env` by default.

The build writes the file before prebuild, readable by the runner user alone,
masks each value in the log and logs only the names, and removes the file
right after the build lane, whether the build passed or not. Without the
secret nothing is written. A path outside the app's directory, a directory the
checkout does not have, a file the repository already commits, a secret
with no `NAME=value` line, and an `EXPO_PUBLIC_*` name in it each fail the job before the build, naming the fix.

```yaml
# cd-internal.yml's internal job, in a react-native-config app
    with:
      app-env-file: .env.ci
      # react-native-config reads the file ENVFILE names.
      environment-variables: '{"ENVFILE":".env.ci"}'
    secrets:
      APP_ENV_FILE: ${{ secrets.APP_ENV_FILE }}
```

The secret is a GitHub secret: a repository one, or an environment one where
`stage-environment` gives the internal and production builds different values.
The values end up inside the app (react-native-config writes them into
`BuildConfig` and the iOS plist), so this keeps them out of the repository and
the logs, not out of the binary: a value that must stay secret from users does
not belong in an app at all. A non-secret value goes in
[`environment-variables`](#environment-variables) instead.

In an Expo app, a value the JavaScript bundle or `app.config` reads goes in
`environment-variables`, never in the env file: the OTA publish and
`build-prepare.yml`'s fingerprint never see the file, so an OTA update would
ship the value undefined. The file refuses `EXPO_PUBLIC_*` names for that
reason (Expo inlines them into the bundle, so they are not secret either). It is
for values native build steps read, such as react-native-config's `ENVFILE`.

### Preparing from a release tag

`build-prepare.yml`'s `release-tag` changes three things together, and they only
make sense together:

1. **The checkout ref** becomes the tag (`ref: ${{ inputs.release-tag || inputs.ref }}`).
2. **The gated and stamped commit** becomes that tag's commit, resolved by
   `scripts/release/target-sha.sh` (`git rev-parse "$TAG^{commit}"`, fetching the
   tag if the clone lacks it) and exposed as the `sha` output. `require-green-workflow`
   polls for *that* commit's run, and `build-info.json` records it.
   `github.sha` is the wrong value here: on a `release: published` event it is
   the default branch's tip when the event fired, which may already be ahead of
   the tag — so gating on it checks the wrong commit's CI and stamps the binary
   with a commit it was not built from.
3. **The store notes** come from that release's body (`gh release view TAG --json body`,
   written to `$WORKFLOWS_OUT/release-body.md`), passed to the [store notes](#store-notes)
   generator as `--from-body <file> --body-section`. An empty body is fatal rather than a
   silent fall back to commit subjects: the caller asked for this release's
   notes, and shipping a git log to the stores instead would look like success.

### Promoting a pre-release's assets

> **`publish-github-release.yml` runs no `Setup`.** That job installs nothing — it only
> talks to the GitHub API — so its steps use the literal `.workflows/scripts/…` path
> (`$WORKFLOWS_DIR` is published by the setup action and is empty there) and rely on the
> runner image for `gh`, `bash` and **`node`** (the `Merge platform build-info`
> step parses JSON with it). All three are on GitHub-hosted `ubuntu-latest`; a
> self-hosted `linux-runner` must provide them.

`publish-github-release.yml`'s `promote` with `from-tag` downloads every asset of the
pre-release and re-uploads it to the target tag (`--clobber`), regenerating
`SHA256SUMS` over the merged set. The point is that the promoted release ships
**the same bytes that were tested**, not a rebuild from the same source — a
rebuild is a different binary, with a different signature and a different
fingerprint, and the OTA gate downstream compares fingerprints.

**This run's files win.** The carried-forward assets are staged in a scratch
directory and copied in only where this run has no file of that name. Both
sides carry `build-info.json`, `store-notes.json`, `store-notes.txt` and
`release-notes.md`, and the source is by definition an earlier stage: promoting `vX.Y.Z`
from `vX.Y.Z-build.N` must keep the beta run's `"stage"` and its
release-body-derived notes, not the internal run's — the more so because the
same `build-info.json` becomes the OTA gate's fingerprint baseline downstream.

**A `from-tag` that carries none of the fixed asset set is fatal**, before
anything is uploaded, before the release leaves pre-release and before
`delete-source` can delete anything. That is what a `from-tag` pointing at a
release which never received its binaries looks like — most often because
`build-number-offset` changed between stages, so the computed pre-release tag
names a release that does not exist or is empty. The old behaviour was a
silently empty promoted release plus a deleted source.

`delete-source: true` then removes the pre-release and its tag, but only after
the upload succeeded: deleting first would leave no copy of the binaries
anywhere if the upload then failed. Re-running a promote whose source is already
gone logs that and continues, so a retried job is not blocked by its own first
attempt.

#### A development build stays off a release

With `android-signing-enabled` off (and store uploads off, which would turn it
on), `build-android.yml` signs with the debug key, which anyone has. An app
installed from such a build can be handed a forged update, and can never be
updated to the real one. `build-android.yml` records it, as
`artifacts.androidSigning: "development"` in
[`build-info.json`](#build-infojson), and `promote` and `latest` act on it:

- the `.aab`, the `.apk` and `mapping.txt` are not attached to the release;
- the release gets an "Android app not attached" section that says why, and the
  run a warning. The section goes away when the same tag is promoted again with
  a build signed for release;
- the `from-tag` pre-release is kept, whatever `delete-source` says, because it
  has the only copy.

A release that already has a development build of its own is refused, before it
leaves pre-release: an upload removes nothing, and that may be the only copy.
Delete the files or sign the build, then run it again.

Otherwise the release still succeeds, so an app with no store accounts can rehearse
the whole path. The pre-release `create-prerelease` makes keeps its development
build: that is the one testers install to try a commit. A build with no signing
record (made before this was recorded, or by a build of your own) is attached
with a warning. iOS needs no such rule: with signing off no `.ipa` is packaged.

### `type: number` inputs and repo variables

`build-number-offset` (`build-prepare.yml`) and `rollout`
(`publish-ota.yml`) are `type: number`. A repository variable is always a
*string*, and an **unset** one is the empty string, which is not a number — so
`with: rollout: ${{ vars.OTA_ROLLOUT }}` fails the workflow with a type error on
any repo that has not set the variable. Wrap it:

```yaml
    with:
      build-number-offset: ${{ fromJSON(vars.WORKFLOWS_BUILD_NUMBER_OFFSET || '1000') }}
      rollout: ${{ fromJSON(vars.OTA_ROLLOUT || '100') }}
```

`||` yields the first truthy operand, so an unset (empty, falsy) variable falls
through to the quoted literal, and `fromJSON` turns whichever string won into a
number.

### The lanes: one import

The lanes are not yours to carry. `@blinkbitcoin/app-tooling` ships them in
`fastlane/` (`Fastfile` and `lanes/`), and your `fastlane/Fastfile` is one line:

```ruby
import '../node_modules/@blinkbitcoin/app-tooling/fastlane/Fastfile'
```

You keep `Appfile`, `Matchfile`, a `Pluginfile` with the Huawei plugin if you
upload there, the `Gemfile` that pins fastlane, and `metadata/` and
`screenshots/` under your fastlane directory (the `fastlane-directory` input
moves it). The Contract job follows that import: the lane rows read the
package's lanes as if they were yours, and hold them to the same App Review
secret names. An app that writes lanes of its own keeps the rows' requirements.

Expo or bare is the `native-stack` the workflows already resolve;
`fastlane.sh` passes it to the lanes. On `bare` the iOS build stamps the
release's version and build number into the committed Xcode project before the
archive, where Expo's prebuild wrote them; and `android/app/build.gradle` reads
the four `ANDROID_UPLOAD_*` gradle properties for its release signing config
and `APP_VERSION` / `APP_BUILD_NUMBER` for its version. The snippet is in the
package README, under "Fastlane lanes".

### The five Fastfile contract variables

The package's Fastfile (`@blinkbitcoin/app-tooling/fastlane/Fastfile`, which an
app's own `fastlane/Fastfile` imports) asserts, in `before_all`, for **every
lane on both platforms**:

```ruby
require_env!(%w[APP_VERSION APP_BUILD_NUMBER IOS_BUNDLE_ID IOS_SCHEME ANDROID_PACKAGE])
```

and it rejects a value that is empty after `strip`. So the iOS build must pass
`ANDROID_PACKAGE` and the Android build must pass `IOS_BUNDLE_ID` /
`IOS_SCHEME`, however odd that reads: a lane that never touches the other
platform still fails in `before_all` before its body runs. That is why all five
are **required inputs** on `build-ios.yml`, `build-android.yml` and
`publish-store.yml` — an empty default would look like "the Fastfile will work
it out" and fail on the first real run instead.
`test/workflow-shape.bats` asserts that every step calling `fastlane.sh`
receives all five, from the job env or its own.

Paths handed to a lane are made absolute by `scripts/release/fastlane.sh` before
`bundle exec` — `WORKFLOWS_OUTPUT_DIR`, `BUILD_INFO_FILE`, `STORE_NOTES_FILE`,
`STORE_NOTES_JSON`, `ANDROID_UPLOAD_KEYSTORE_PATH`,
`PLAY_SERVICE_ACCOUNT_JSON_PATH`, `ASC_KEY_P8_PATH`, `BUNDLETOOL_JAR`. fastlane
runs a lane with its working directory set to `fastlane/`, not the project root,
so a relative path silently resolves one directory too deep.

Credentials reach the lane as **both** forms: `decode-secrets.sh` writes the
file and exports its path, *and* the base64 secret itself is put in the lane
step's environment. The template's `shared.rb` reads
`ENV.fetch('ASC_KEY_P8_BASE64')` with `is_key_content_base64: true`, so passing
only the decoded path would raise `KeyError` on the first App Store Connect
lane. `test/workflow-shape.bats` asserts that every secret a lane workflow
declares reaches a `fastlane.sh` step's `env:`.

### The OTA fingerprint gate

`scripts/ota/fingerprint-gate.sh` compares the fingerprint of the commit being
published against `fingerprint.ios` / `fingerprint.android` in the channel's
baseline `build-info.json`, per platform, and **dies on any mismatch**. This is the most
important guard in the release path: an update whose JS expects a native module
the installed binary does not have does not fail loudly — it crashes on launch,
for every user on the channel, and the only fix is a new store build. A
`build-info.json` without a `fingerprint` block is treated as a failure, not a
pass.

**Where the baseline comes from.** `scripts/ota/baseline.sh` downloads the
`build-info.json` **asset of the release named by `baseline-tag`**
(`gh release download "$TAG" --pattern build-info.json`), not an artifact of the
current run. This is not a stylistic choice: `actions/download-artifact` can
only resolve artifacts produced by the run it executes in, so wiring the gate to
a same-run artifact would compare the current commit's fingerprint against
itself — the gate would pass unconditionally and stop guarding anything. A
missing tag, a missing release, or a release with no `build-info.json` asset is
fatal for the same reason; there is no silent pass. Point `baseline-tag` at the
release of the store build **currently installed on that channel**, or pass
`latest` for the newest published release that is neither a draft nor a
pre-release (the `-build.N` internal pre-releases never are). A hotfix wants
exactly that, and `latest` with no such release is fatal too.

The same file also answers the smoke check's question. Once the gate has
passed, this commit fingerprints exactly as the baseline does, and that
fingerprint is the runtime version the update is served under, so an empty
`runtime-version` sends each platform's own baseline fingerprint (the smoke
check asks for iOS and for Android). A caller no longer carries the fingerprint from a job of its
own; one that passes `runtime-version` still wins.

On the Expo stack, fingerprints are computed with the consumer's own `@expo/fingerprint`
devDependency: `npx --no fingerprint fingerprint:generate --platform <ios|android>`
run in the consumer root, so the consumer's `fingerprint.config.js` is picked
up automatically. `--no` (not `--yes`) is deliberate — the bin must come from
the consumer's lockfile, never from whatever npm package happens to be named
`fingerprint`. On the bare stack the fingerprint is a sha256 over the files git
tracks under `ios/` (or `android/`), `pnpm-lock.yaml` and the `native-extra-globs`
matches (`scripts/native/bare/fingerprint.sh`), in the same fields — see
[Expo or bare](#expo-or-bare).

### Release secrets and how they reach the lanes

`scripts/release/decode-secrets.sh` turns the key secrets into files under
`$RUNNER_TEMP/secrets` (mode `600` inside a `700` directory) and publishes
their paths through `$GITHUB_ENV`:

| Secret | File | Exported path variable |
| --- | --- | --- |
| `ANDROID_UPLOAD_KEYSTORE_BASE64` | `upload.keystore` | `ANDROID_UPLOAD_KEYSTORE_PATH` |
| `PLAY_SERVICE_ACCOUNT_JSON` (the raw service-account file, not base64) | `play-service-account.json` | `PLAY_SERVICE_ACCOUNT_JSON_PATH` |
| `ASC_KEY_P8_BASE64` | `asc-key.p8` | `ASC_KEY_P8_PATH` |

It never echoes a value — only the variable name, the destination path and the
decoded byte count — and a value that decodes to zero bytes (a truncated
copy-paste, the classic failure) is fatal rather than silently producing an
empty key file. `PLAY_SERVICE_ACCOUNT_JSON` is written verbatim and has to
parse as JSON: a half-pasted service account
would otherwise only fail deep inside a Play lane, after the build.

The lanes themselves read: `APP_VERSION`, `APP_BUILD_NUMBER`,
`STORE_NOTES_FILE`, `STORE_NOTES_JSON`, `IOS_BUNDLE_ID`, `IOS_SCHEME`,
`ANDROID_PACKAGE`, `BUILD_INFO_FILE`, `WORKFLOWS_OUTPUT_DIR`, plus `ASC_KEY_ID`, `ASC_ISSUER_ID`,
`ASC_KEY_P8_BASE64`, `MATCH_PASSWORD`, `MATCH_GIT_URL`,
`MATCH_GIT_BASIC_AUTHORIZATION`, `ANDROID_UPLOAD_KEYSTORE_PASSWORD`,
`ANDROID_UPLOAD_KEY_ALIAS`, `ANDROID_UPLOAD_KEY_PASSWORD` and
`PLAY_SERVICE_ACCOUNT_JSON`.

### `build-info.json`

```json
{
  "sha": "…",
  "version": "1.2.3",
  "buildNumber": 1042,
  "stage": "internal",
  "fingerprint": { "ios": "…", "android": "…" },
  "expoSdk": "54.0.0",
  "reactNative": "0.81.0",
  "workflowRunId": "…",
  "artifacts": { "apkSha256": "…", "aabSha256": "…", "androidSigning": "release" }
}
```

Written by `scripts/release/build-info.sh`. Adding a key is fine; renaming one
is a breaking change for the OTA gate and the store lanes alike. `expoSdk` and
`reactNative` are the installed versions, read from each package's own
`package.json`, not the ranges your `package.json` declares; a package that is
not installed is `null`. On a laptop, `build-info.sh --standalone` from
`@blinkbitcoin/app-tooling` writes the same record, resolving the version and
computing the fingerprints itself. `stage` falls back to `development` when
`WORKFLOWS_STAGE` is unset; `build-prepare.yml`'s `stage` input defaults to
`internal` because a prepare run is by definition producing a build for at least
the internal track.

`artifacts` is empty as `build-prepare` writes it and is filled in later, by the
job that produces the binaries: `build-android.yml` and `build-ios.yml` run
`scripts/release/artifact-hashes.sh` between the `build` and `verify` lanes,
which writes an enriched **copy** into `$WORKFLOWS_OUTPUT_DIR` carrying
`artifacts.apkSha256` / `artifacts.aabSha256` (Android) or
`artifacts.ipaSha256` (iOS; empty for an unsigned build, which packages no .ipa). The `verify` lane reads that copy
(`BUILD_INFO_FILE` points at it), so the `verify-android` your lane runs can compare
the universal apk against the digest recorded for it. The build-info copy is
never edited in place: both platform jobs download it, and two jobs must not
write one file.

The same copy says how the build was signed: `artifacts.androidSigning` or
`artifacts.iosSigning`, `release` when `<platform>-signing-enabled` was on and
`development` when it was off. The `verify` lane that runs next holds the
binaries to the same switch.

**How the digests reach the release.** The copy that travels with the binaries
is uploaded as **`build-info.android.json`** (with the aab) or
**`build-info.ios.json`** (with the .ipa), not `build-info.json`.
`publish-github-release.yml` stages several artifacts into one directory with
`merge-multiple: true`, and that merge has **no defined order** — two artifacts
carrying the same filename would make the release's record a coin toss, with
either the digests or the whole record losing, silently. With distinct names the
collision cannot happen, and a `Merge platform build-info` step
(`scripts/release/merge-build-info.sh`) folds every `build-info.<platform>.json`
into `build-info.json` after both downloads and before the upload. Only
`artifacts` is taken from those copies: a platform record is a mid-job snapshot
and must not be able to put a stale `sha` or `stage` back on the release. A
`promote` takes the `artifacts` of the `from-tag` pre-release's record the same
way, so the release's record names the binaries it carries, until a later stage
uploads its own record: production's has an empty `artifacts`.

### Store notes

The store notes come from `gen-store-notes`, a program in
`@blinkbitcoin/app-tooling`. `build-prepare.yml` and `pr-store-notes.yml` run
it through `scripts/release/gen-store-notes.sh`, from the `.workflows` checkout at your
pin, in your `working-directory`. You ship no generator of your own: a
`scripts/release/notes.mjs` is not run (the run warns), and the
`no-copy.gen-store-notes` row of the [contract check](#no-copies-of-this-family)
blocks it.

It renders grouped, plain-text notes (New, Improved, Fixed) that every store
accepts, and nothing it writes carries a link, a commit hash, a PR number, a
ticket key or markup:

- **Source.** A release body when there is one (`release-tag`,
  `release-body-file`, or the release PR's body): its changelog bullets, or its
  `## Store notes` section as written when it has one (`--body-section`).
  Otherwise the conventional commit subjects since the last `v*` tag; a
  `refactor` reaches the notes only with a `[user-visible]` marker.
- **Locales.** `store-notes-locales` when set, else one per locale directory under
  your `fastlane/metadata/ios`, else `en-US`.
- **Output.** `store-notes.json` (`{"<locale>": {"testflight", "play", "appstore"}}`,
  each cut to that store's limit) and `store-notes.txt`, which the lanes read.
  `STORE_NOTES_INCLUDE_CHANGELOG=true` appends the full changelog, chores
  included.
- **LLM pass (optional).** With `STORE_NOTES_LLM_PROVIDER` set to `anthropic`
  or `openai` and its key passed as a secret, a model rewrites the notes. The
  answer is used only when every locale passes the same checks; a missing key,
  an HTTP error or a rejected answer is a warning and the deterministic notes
  ship. `STORE_NOTES_LLM_MODEL` picks the model, `STORE_NOTES_LLM_EFFORT`
  the reasoning effort (`none`, `low`, `medium`, `high` or `max`, `max` when
  unset), `STORE_NOTES_LLM_EXTRA_PARAMS` a JSON object merged into the
  request (a `null` value removes that field), and `OPENAI_BASE_URL` points the
  `openai` provider at any compatible endpoint. A malformed effort or extra
  parameters fails the step rather than quietly drafting something else.

#### The prompt, and what your app adds to it

The model's system prompt is the package's `store-notes.prompt.md`, followed
by your `store-notes.prompt.md` at the root of `working-directory` when you
keep one. It used to be called `release-notes.prompt.md`; under that name it
is not read, and the run warns. The package's part holds everything the
generator depends on: the locales and the character limit it fills in, the
store limits, the tone every store listing wants, and the JSON answer it
validates. Yours says what only your app knows, and it is told to win wherever
it is more specific:

```markdown
## Product

- **Name:** Acme Wallet
- **Audience:** people paying and getting paid on their phone, not developers.

## Tone

Warm and brief. Say "you", never "the user".
```

It may use the same placeholders, `{{locales}}` and `{{limit}}`; any other
`{{name}}` fails the step, so a typo never reaches the model as literal braces.
It cannot change the answer's format: an answer that is not the JSON object the
package's part asks for is rejected and the deterministic notes ship. Without
the file, the package's part is the whole prompt.

On a laptop, the same program from the installed package:

```sh
pnpm exec gen-store-notes --from-commits --out -                          # since the last v* tag
pnpm exec gen-store-notes --from-body RELEASE_BODY.md --body-section --out dist/
pnpm exec gen-store-notes --tag v1.4.0                                    # a release's body, through gh
pnpm exec gen-store-notes --pr 67                                         # a release PR's body, through gh
```

`--tag` and `--pr` read the body with `gh release view` and `gh pr view` in
your repository, and imply `--body-section`, so a reviewed `## Store notes`
section is what you see. `--preview` picks the source itself: `--tag` or
`--pr` when given, else the `TAG` or `PR` environment variable, else the
commits since the last `v*` tag. That makes a preview target one line with no
shell in it, which `check-make-recipes` requires; make hands
`make gen-store-notes TAG=v1.4.0` to the recipe's environment:

```make
store-notes: ## Preview store notes for HEAD (TAG=vX.Y.Z uses that release body, PR=N that release PR's body)
	pnpm exec gen-store-notes --preview
```

Only `--preview` reads `TAG` and `PR`: they are common names, and a CI step
that happens to carry one must not change where its notes come from. Both set
at once, a pull request that is not a number, a missing `gh`, a tag or pull
request that does not exist and an empty body each fail with the reason.

The provider adapters it uses are exported for an app's own LLM calls:
`@blinkbitcoin/app-tooling/llm` (`adapterFor`, `KEY_ENV`, `EFFORTS`,
`parseEffort`, `parseExtraParams`) and `@blinkbitcoin/app-tooling/llm-request`
(`thinks`, `mergeRequest`, `unfence`). With `/ports` and `/check-ports` they
are, besides the presets, the only modules the package exports for import, each
with exactly the names its README lists under
[What an app imports](../packages/app-tooling/README.md#what-an-app-imports);
`gen-store-notes` and every other program is run, never imported. The release
bodies and model answers its tests use are in
`packages/app-tooling/fixtures/store-notes/`, at `$WORKFLOWS_DIR` in CI.

### Consumer-side release scripts

The workflows run your fastlane lanes, and your `verify` lanes run the release
verifiers this family ships. You ship none of them: the package carries them,
and a copy in your repository is a `no-copy.release-verify` failure in the
contract check.

| Package path | Called by | Checks |
| --- | --- | --- |
| `node_modules/@blinkbitcoin/app-tooling/release/verify-ios.sh <ipa-or-app> [--no-signing]` | your `ios verify` lane | The archive, its signing, its bundle and its OTA configuration |
| `node_modules/@blinkbitcoin/app-tooling/release/verify-android.sh <aab> <apk> [--cert-sha256 X]` | your `android verify` lane | The bundle and the universal APK, their signing and the digests `build-info.json` records |

Run them with `bash`, not through `node_modules/.bin`: they source
`lib/verify-common.sh` beside them. The originals are `scripts/release/` and
`scripts/lib/verify-common.sh` here.

A consumer ships no `scripts/release/resolve-version.sh` of its own. The
package carries `release/resolve-version.sh`, a byte-identical copy of the
script `build-prepare.yml` runs, and `make version` runs it as
`node_modules/@blinkbitcoin/app-tooling/release/resolve-version.sh`. A copy in
your repository is a `no-copy.resolve-version` failure in the contract check:
two copies could *disagree*, and a tag build and an OTA build of the same
commit resolving different versions is the failure this guards against.
**It never writes `$GITHUB_ENV`**: resolving a version and publishing it into
a job's environment are two different jobs, and the script also runs on a
developer machine under `make version`, where `$GITHUB_ENV` does not exist.
`build-prepare.yml` passes the two values to the steps that need them from the
resolve step's outputs, explicitly.

It also rejects a non-numeric `BUILD_NUMBER_OFFSET`. Bash reads `abc` as
`0`, which pushes the build number *below* the previous build's, and the stores
reject that permanently with a message naming neither the variable nor the
script.

It prints `APP_VERSION=X.Y.Z` and `APP_BUILD_NUMBER=N`, writes `version` /
`build-number` to `$GITHUB_OUTPUT`, and resolves in this order, first match
wins:

1. a stable `vX.Y.Z` tag pointing at HEAD;
2. a release-please release commit, `chore(<scope>): release X.Y.Z` — **the
   release build's only source**: on that commit the tag does not exist yet
   (release-please creates it from the same push), a `push` event carries no
   `$RELEASE_PR_TITLE`, and the PR is already closed, so without this the build
   was labelled with a patch bump of the *previous* tag. Both `HEAD` and
   `HEAD^2` are checked: a squash or rebase merge carries the release subject on
   HEAD itself, while a **merge commit**'s own subject is
   `Merge pull request #N from …` and the release commit is its second parent —
   so a repository whose merge button is set to "Create a merge commit" would
   otherwise fall silently back to the patch bump. Both are matched anchored, so
   a merge whose branch name quotes the subject is not a release commit.

   `<scope>` is the **release branch's name**, because that is what release-please
   scopes its commit with: `chore(main): …` on `main`, `chore(master): …` on
   `master`. It defaults to `$GITHUB_REF_NAME`, falling back to `main` outside
   Actions, and `WORKFLOWS_RELEASE_SCOPE` overrides it for a `release-please-config.json`
   whose scope is not the branch name. Hardcoding `main` meant a consumer
   releasing from any other branch matched nothing here and fell through to the
   patch bump at step 5 — a wrong version on a real release, with no error;
3. a version inside `$RELEASE_PR_TITLE`;
4. the open `autorelease: pending` PR's title (only when `GH_TOKEN` is set);
5. the newest **stable** `vX.Y.Z` tag with its patch component bumped;
6. `0.0.1` when the repository has no stable version tag at all.

Prerelease tags (`v1.2.3-rc.1`) are ignored at every step: they never win at
HEAD and never seed the bump, so a repository that has only ever cut release
candidates starts at `0.0.1` rather than regressing from them. The build number
is the first-parent commit count plus `BUILD_NUMBER_OFFSET`.

## Pipeline workflows

The release workflows above are the building blocks. Four more are whole
pipelines made of them: the job graph a caller used to write out in a `cd-*.yml`
file, so that file is only what a workflow's own file can hold: the **trigger**,
the **concurrency group**, the **permissions** and the **secrets**. A pipeline
calls its leaves with local `uses: ./.github/workflows/...` paths, which resolve
to the same commit as the pipeline itself, so one pin moves all of them. The
nesting is three levels (the caller, the pipeline, the leaf).

Rules that hold for all four:

- **Settings are inputs.** A pipeline never reads `vars`: the caller passes each
  toggle and identifier, so the contract check sees every one of them. An unset
  repository variable is the empty string, so a `number` input takes
  `fromJSON(vars.X || '1000')` and a `boolean` one takes `vars.X == 'true'`.
- **Secrets are explicit.** Every secret is declared `required: false`; the
  caller passes the ones its stage needs by name, and the pipeline forwards each
  leaf only the secrets that leaf declares.
- **The caller grants the union of the permissions** the pipeline's jobs ask
  for (stated per pipeline below): a called workflow can only narrow its
  caller's token.
- **The concurrency group stays in the caller**, because a reusable workflow
  cannot name one for its caller. The store jobs of `publish-internal.yml` join
  the shared `release` queue on their own, as they did as caller jobs.
- **`github.*` is the caller's.** `github.sha`, `github.event_name` and the run id
  are those of the run that called the pipeline, so a dispatch's own values
  (`tag`, `action`, `platforms`) are passed as inputs.
- **Callers keep their file names.** `require-green-workflow`, `dispatch-on-release`
  and a `workflow_run` listener name the caller's workflow files and display
  names, so renaming `cd-internal.yml` or its `name:` still breaks them.

### `publish-internal.yml`

Every commit on the default branch becomes a signed, uploaded internal build, in
one call: `build-prepare.yml` (with the green gate and the reserved build tag),
`build-ios.yml` and `build-android.yml`, the TestFlight and Play uploads (and
Huawei AppGallery when it is on), a `vX.Y.Z-build.N` pre-release carrying every
artifact, and an optional OTA publish on the `internal` channel. It is
`build-prepare` → builds → uploads → `publish-github-release` → `publish-ota`,
the chain a caller used to spell out as eight `uses:` jobs.

The caller keeps what only a workflow's own file can hold: the `push` trigger,
the **per-commit** concurrency group (`release-internal-${{ github.sha }}`, so
two quick pushes never evict a pending build while this one waits for CI), the
permissions, and the secrets. The store jobs, the OTA job, and nothing else,
join the shared `release` queue on their own. Uploads imply signing, so
`store-uploads-enabled` signs both builds even when the two signing inputs are
off. The pre-release waits for the two builds and the two store uploads, but
runs whenever both builds passed, so a repository with store uploads off still
publishes every artifact, and Huawei, which it does not wait for, never holds
it up.

| Input | Default | Meaning |
| --- | --- | --- |
| `repository`, `ref`, `working-directory`, `linux-runner`, `macos-runner`, `native-cache-version` | (as above) | Passed to every job the pipeline calls |
| `native-stack` | `''` | expo or bare, passed to every native job (empty detects it: expo when package.json has expo and git tracks nothing under ios/, else bare) |
| `fastlane-directory` | `fastlane` | The consumer's fastlane directory relative to working-directory |
| `ios-bundle-id` | (required) | iOS bundle identifier (a Fastfile contract variable, asserted for every lane on both platforms) |
| `ios-scheme` | (required) | Xcode scheme |
| `android-package` | (required) | Android application id |
| `build-number-offset` | `1000` | Added to the commit count to make the build number. A number, so a caller passes fromJSON(vars.X \|\| '1000') for an unset variable |
| `environment-variables` | `{}` | JSON object of non-secret variables for the prebuild, the lanes and the consumer scripts (APP_VARIANT, OTA_ENABLED, EXPO_UPDATES_URL, EXPO_APP_ID, the EXPO_PUBLIC_* values), also forwarded to the OTA job's `publish-ota.yml`, so its fingerprint gate and `eoas` resolve the configuration this build was fingerprinted with. It is a workflow input, so unmasked: build-env.sh refuses a key that looks like a credential |
| `app-env-file` | `.env` | Where both builds write the `APP_ENV_FILE` secret, relative to `working-directory` — see [The app's env file](#the-apps-env-file) |
| `app-variant` | `production` | The APP_VARIANT value the store lanes run under |
| `green-workflow` | `ci.yml` | The caller's CI workflow file that must be green for this commit before anything builds |
| `stage-environment` | `internal` | The GitHub environment the build and store jobs run in |
| `xcode-version` | `''` | Xcode version for the iOS build (empty takes the pinned one, [Platform versions](#platform-versions)) |
| `ios-signing-enabled` | `false` | Sign the iOS build even when store uploads are off (uploads imply signing) |
| `android-signing-enabled` | `false` | Sign the Android build even when store uploads are off (uploads imply signing) |
| `testflight-internal-group` | `''` | TestFlight internal testing group the build is added to |
| `play-update-priority` | `''` | Google Play in-app update priority |
| `play-release-status` | `''` | Release status of the internal Play upload: `completed` or `draft`. A Play app that has never been published only accepts `draft`, so set `draft` until the first release is live; empty means `completed` |
| `store-uploads-enabled` | `false` | Whether the store jobs run. Off, the pipeline still builds, verifies and publishes its artifacts, so a repository with no store credentials works |
| `huawei-uploads-enabled` | `false` | Whether the Huawei AppGallery job runs, on top of store-uploads-enabled. A repository shipping only to Apple and Google must not acquire a third submission by turning store uploads on |
| `dry-run` | `false` | Run every store job without touching a store: each passes it to `publish-store.yml`, whose lane then logs every store call and changes nothing - see [Dry-running a lane](#dry-running-a-lane). The store jobs still run only with `store-uploads-enabled` on |
| `huawei-environment-variables` | `{}` | JSON object of the non-secret variables the Huawei lane reads (HUAWEI_APP_ID, HUAWEI_UPLOADS_ENABLED, HUAWEI_SUBMIT_DELAY_SECONDS, HUAWEI_FEEDBACK_EMAIL, HUAWEI_TEST_DAYS), with APP_VARIANT |
| `ota-enabled` | `false` | Whether the OTA publish job runs |
| `ota-cli-version` | `3.2.8` | Exact `eoas` version for the OTA publish, forwarded to `publish-ota.yml`, defaulting to the one this release pins (`OTA_CLI_VERSION` in `packages/app-tooling/versions.json`), so pass one only to override it. Empty fails the publish (`scripts/ota/publish.sh` refuses an unpinned CLI) |
| `manifest-url` | `''` | Update server manifest URL for the smoke check after a publish (empty skips it) |

Secrets, all optional: `consumer-token`, `MATCH_PASSWORD`, `MATCH_GIT_URL`, `MATCH_GIT_BASIC_AUTHORIZATION`, `ASC_KEY_ID`, `ASC_ISSUER_ID`, `ASC_KEY_P8_BASE64`, `ANDROID_UPLOAD_KEYSTORE_BASE64`, `ANDROID_UPLOAD_KEYSTORE_PASSWORD`, `ANDROID_UPLOAD_KEY_ALIAS`, `ANDROID_UPLOAD_KEY_PASSWORD`, `PLAY_SERVICE_ACCOUNT_JSON`, `HUAWEI_CLIENT_ID`, `HUAWEI_CLIENT_SECRET`, `OTA_PUBLISH_TOKEN`, `APP_ENV_FILE`. The caller grants `contents: write` and `actions: read`.

```yaml
# .github/workflows/cd-internal.yml
name: CD / Internal
on:
  push:
    branches: [main]
concurrency:
  group: release-internal-${{ github.sha }}
  cancel-in-progress: false
permissions:
  contents: read
jobs:
  internal:
    name: Internal
    uses: blinkbitcoin/shared-workflows/.github/workflows/publish-internal.yml@3ec826bdaf20eaed38774915bd9924ca447c9538 # v0.34.0
    permissions:
      contents: write
      actions: read
    with:
      ios-bundle-id: ${{ vars.IOS_BUNDLE_ID }}
      ios-scheme: ${{ vars.IOS_SCHEME }}
      android-package: ${{ vars.ANDROID_PACKAGE }}
      build-number-offset: ${{ fromJSON(vars.BUILD_NUMBER_OFFSET || '1000') }}
      environment-variables: >-
        {"APP_VARIANT":"production",
        "OTA_ENABLED":"${{ vars.OTA_ENABLED }}",
        "EXPO_UPDATES_URL":"${{ vars.EXPO_UPDATES_URL }}",
        "EXPO_APP_ID":"${{ vars.EXPO_APP_ID }}"}
      store-uploads-enabled: ${{ vars.STORE_UPLOADS_ENABLED == 'true' }}
      ota-enabled: ${{ vars.OTA_ENABLED == 'true' }}
      manifest-url: ${{ vars.EXPO_UPDATES_URL }}
    secrets:
      MATCH_PASSWORD: ${{ secrets.MATCH_PASSWORD }}
      MATCH_GIT_URL: ${{ secrets.MATCH_GIT_URL }}
      ASC_KEY_ID: ${{ secrets.ASC_KEY_ID }}
      ASC_ISSUER_ID: ${{ secrets.ASC_ISSUER_ID }}
      ASC_KEY_P8_BASE64: ${{ secrets.ASC_KEY_P8_BASE64 }}
      PLAY_SERVICE_ACCOUNT_JSON: ${{ secrets.PLAY_SERVICE_ACCOUNT_JSON }}
      ANDROID_UPLOAD_KEYSTORE_BASE64: ${{ secrets.ANDROID_UPLOAD_KEYSTORE_BASE64 }}
      ANDROID_UPLOAD_KEYSTORE_PASSWORD: ${{ secrets.ANDROID_UPLOAD_KEYSTORE_PASSWORD }}
      ANDROID_UPLOAD_KEY_ALIAS: ${{ secrets.ANDROID_UPLOAD_KEY_ALIAS }}
      ANDROID_UPLOAD_KEY_PASSWORD: ${{ secrets.ANDROID_UPLOAD_KEY_PASSWORD }}
      OTA_PUBLISH_TOKEN: ${{ secrets.OTA_PUBLISH_TOKEN }}
```

### `publish-beta.yml`

Promotes the build internal already made, in one call. It never builds:
`build-prepare.yml` with `release-tag` waits for that exact commit's internal
pipeline to be green (and, with `require-green-dispatch`, starts it once at the
tag when it is missing or red), then the TestFlight external and Play beta
promotions, the move of the pre-release onto the `vX.Y.Z` release (`promote`,
`from-tag`, `delete-source`), Huawei open testing, the store notes appended to
the release body, and the OTA publish on the `beta` channel. Beta ships bytes
that were tested on internal.

The caller keeps the trigger (a `workflow_dispatch` with the tag), the
concurrency group (`release`) and the secrets. The store notes are taken from
the `build-info` artifact's `store-notes.txt`: `append` changes only the release
body and uploads nothing.

| Input | Default | Meaning |
| --- | --- | --- |
| `repository`, `ref`, `working-directory`, `linux-runner`, `macos-runner`, `native-cache-version` | (as above) | Passed to every job the pipeline calls |
| `native-stack` | `''` | expo or bare, passed to every native job (empty detects it: expo when package.json has expo and git tracks nothing under ios/, else bare) |
| `fastlane-directory` | `fastlane` | The consumer's fastlane directory relative to working-directory |
| `ios-bundle-id` | (required) | iOS bundle identifier (a Fastfile contract variable, asserted for every lane on both platforms) |
| `ios-scheme` | (required) | Xcode scheme |
| `android-package` | (required) | Android application id |
| `build-number-offset` | `1000` | Added to the commit count to make the build number. A number, so a caller passes fromJSON(vars.X \|\| '1000') for an unset variable |
| `environment-variables` | `{}` | JSON object of non-secret variables for the prebuild, the lanes and the consumer scripts (APP_VARIANT, OTA_ENABLED, EXPO_UPDATES_URL, EXPO_APP_ID, the EXPO_PUBLIC_* values), also forwarded to the OTA job's `publish-ota.yml`, so its fingerprint gate and `eoas` resolve the configuration this build was fingerprinted with. It is a workflow input, so unmasked: build-env.sh refuses a key that looks like a credential |
| `app-variant` | `production` | The APP_VARIANT value the store lanes run under |
| `tag` | (required) | The `vX.Y.Z` release tag to promote. It becomes the checkout ref, the gated and stamped commit and the source of the store notes |
| `green-workflow` | `cd-internal.yml` | The caller's internal build workflow file, which must be green for the tag's commit and is started once at the tag when it is missing or red |
| `stage-environment` | `beta` | The GitHub environment the store jobs run in |
| `testflight-external-group` | `''` | TestFlight external testing group the build is promoted to |
| `store-uploads-enabled` | `false` | Whether the store promotion jobs run. Off, no store is touched, and the pipeline still moves the GitHub release onto the tag, publishes its store notes and, with `ota-enabled` on, the OTA update, so a repository with no store credentials works |
| `huawei-uploads-enabled` | `false` | Whether the Huawei AppGallery job runs, on top of store-uploads-enabled. A repository shipping only to Apple and Google must not acquire a third submission by turning store uploads on |
| `dry-run` | `false` | Run every store job without touching a store: each passes it to `publish-store.yml`, whose lane then logs every store call and changes nothing - see [Dry-running a lane](#dry-running-a-lane). The store jobs still run only with `store-uploads-enabled` on |
| `huawei-environment-variables` | `{}` | JSON object of the non-secret variables the Huawei lane reads (HUAWEI_APP_ID, HUAWEI_UPLOADS_ENABLED, HUAWEI_SUBMIT_DELAY_SECONDS, HUAWEI_FEEDBACK_EMAIL, HUAWEI_TEST_DAYS), with APP_VARIANT |
| `ota-enabled` | `false` | Whether the OTA publish job runs |
| `ota-cli-version` | `3.2.8` | Exact `eoas` version for the OTA publish, forwarded to `publish-ota.yml`, defaulting to the one this release pins (`OTA_CLI_VERSION` in `packages/app-tooling/versions.json`), so pass one only to override it. Empty fails the publish (`scripts/ota/publish.sh` refuses an unpinned CLI) |
| `manifest-url` | `''` | Update server manifest URL for the smoke check after a publish (empty skips it) |

Secrets, all optional: `consumer-token`, `ASC_KEY_ID`, `ASC_ISSUER_ID`, `ASC_KEY_P8_BASE64`, `APP_REVIEW_EMAIL`, `APP_REVIEW_FIRST_NAME`, `APP_REVIEW_LAST_NAME`, `APP_REVIEW_PHONE`, `APP_REVIEW_DEMO_USER`, `APP_REVIEW_DEMO_PASSWORD`, `APP_REVIEW_NOTES`, `PLAY_SERVICE_ACCOUNT_JSON`, `HUAWEI_CLIENT_ID`, `HUAWEI_CLIENT_SECRET`, `OTA_PUBLISH_TOKEN`. The caller grants `contents: write` and `actions: write`.

```yaml
# .github/workflows/cd-beta.yml
name: CD / Beta
on:
  workflow_dispatch:
    inputs:
      tag:
        description: Release tag to promote (e.g. v1.2.3)
        type: string
        required: true
concurrency:
  group: release
  cancel-in-progress: false
permissions:
  contents: read
jobs:
  beta:
    name: Beta
    uses: blinkbitcoin/shared-workflows/.github/workflows/publish-beta.yml@3ec826bdaf20eaed38774915bd9924ca447c9538 # v0.34.0
    permissions:
      contents: write
      actions: write
    with:
      tag: ${{ inputs.tag }}
      ios-bundle-id: ${{ vars.IOS_BUNDLE_ID }}
      ios-scheme: ${{ vars.IOS_SCHEME }}
      android-package: ${{ vars.ANDROID_PACKAGE }}
      build-number-offset: ${{ fromJSON(vars.BUILD_NUMBER_OFFSET || '1000') }}
      store-uploads-enabled: ${{ vars.STORE_UPLOADS_ENABLED == 'true' }}
      testflight-external-group: ${{ vars.TESTFLIGHT_EXTERNAL_GROUP }}
    secrets:
      ASC_KEY_ID: ${{ secrets.ASC_KEY_ID }}
      ASC_ISSUER_ID: ${{ secrets.ASC_ISSUER_ID }}
      ASC_KEY_P8_BASE64: ${{ secrets.ASC_KEY_P8_BASE64 }}
      PLAY_SERVICE_ACCOUNT_JSON: ${{ secrets.PLAY_SERVICE_ACCOUNT_JSON }}
```

### `publish-production.yml`

Acts on a release beta already promoted, in one call. It never builds. With
`action: release` it runs the binary-side security scanners (`check-security.yml`:
binaries, a fresh prebuild, the bundle and a bill of materials), releases to the
App Store with phased release and to Google Play at an initial staged-rollout
fraction (and to Huawei AppGallery when it is on), marks the GitHub release
latest, appends a stage note, publishes the OTA update on `production`, and with
`web` redeploys the Pages site. `rollout`, `halt`, `resume` and `complete` move
an existing rollout instead.

The store jobs that release wait on the security gate with `!failure() &&
!cancelled()`, so a gate that was switched off (`security-enabled: false`) does
not skip the release. `Release Huawei` is the exception: it has no such
condition, so with the gate off GitHub skips it, while the iOS and Android
releases go on. The stage note is a line naming the action, the platforms,
the rollout and the run, appended as `release-notes-text`: nothing is uploaded.
The caller keeps the trigger (a `workflow_dispatch` carrying `tag`, `action`,
`platforms` and the rollout choices), the concurrency group (`release`) and the
secrets.

| Input | Default | Meaning |
| --- | --- | --- |
| `repository`, `ref`, `working-directory`, `linux-runner`, `macos-runner`, `native-cache-version` | (as above) | Passed to every job the pipeline calls |
| `native-stack` | `''` | expo or bare, passed to every native job (empty detects it: expo when package.json has expo and git tracks nothing under ios/, else bare) |
| `fastlane-directory` | `fastlane` | The consumer's fastlane directory relative to working-directory |
| `ios-bundle-id` | (required) | iOS bundle identifier (a Fastfile contract variable, asserted for every lane on both platforms) |
| `ios-scheme` | (required) | Xcode scheme |
| `android-package` | (required) | Android application id |
| `build-number-offset` | `1000` | Added to the commit count to make the build number. A number, so a caller passes fromJSON(vars.X \|\| '1000') for an unset variable |
| `environment-variables` | `{}` | JSON object of non-secret variables for the prebuild, the lanes and the consumer scripts (APP_VARIANT, OTA_ENABLED, EXPO_UPDATES_URL, EXPO_APP_ID, the EXPO_PUBLIC_* values), also forwarded to the OTA job's `publish-ota.yml`, so its fingerprint gate and `eoas` resolve the configuration this build was fingerprinted with. It is a workflow input, so unmasked: build-env.sh refuses a key that looks like a credential |
| `app-variant` | `production` | The APP_VARIANT value the store lanes run under |
| `tag` | (required) | The `vX.Y.Z` release tag to act on |
| `action` | `release` | What to do with that release - release, rollout, halt, resume or complete |
| `platforms` | `both` | Which stores to act on - both, ios or android. `rollout` is Android-only, so choosing ios with it does nothing |
| `play-rollout-percent` | `10` | Play staged-rollout percentage (rollout and resume; release uses it as the initial fraction) |
| `ios-phased-release` | `true` | Use App Store phased release for action `release` |
| `stage-environment` | `production` | The GitHub environment the store jobs run in (its required reviewers gate the release) |
| `play-update-priority` | `''` | Google Play in-app update priority |
| `security-enabled` | `true` | Run the binary-side security scanners before a release. Off, the gate is skipped and the store jobs do not wait for it |
| `web` | `false` | Redeploy the web site to GitHub Pages after a release |
| `web-base-url` | `''` | Base path the web export is built for, `/<repo>` for a project Pages site and empty for a custom domain; use the same value as the CI web deploy |
| `store-uploads-enabled` | `false` | Whether the store jobs run. Off, no store is touched, and the security scan, the GitHub release, the stage record, OTA and the web deploy still run as their own inputs ask, so a repository with no store credentials works |
| `huawei-uploads-enabled` | `false` | Whether the Huawei AppGallery job runs, on top of store-uploads-enabled. A repository shipping only to Apple and Google must not acquire a third submission by turning store uploads on |
| `dry-run` | `false` | Run every store job without touching a store: each passes it to `publish-store.yml`, whose lane then logs every store call and changes nothing - see [Dry-running a lane](#dry-running-a-lane). The store jobs still run only with `store-uploads-enabled` on |
| `huawei-environment-variables` | `{}` | JSON object of the non-secret variables the Huawei lane reads (HUAWEI_APP_ID, HUAWEI_UPLOADS_ENABLED, HUAWEI_SUBMIT_DELAY_SECONDS, HUAWEI_FEEDBACK_EMAIL, HUAWEI_TEST_DAYS), with APP_VARIANT |
| `ota-enabled` | `false` | Whether the OTA publish job runs |
| `ota-cli-version` | `3.2.8` | Exact `eoas` version for the OTA publish, forwarded to `publish-ota.yml`, defaulting to the one this release pins (`OTA_CLI_VERSION` in `packages/app-tooling/versions.json`), so pass one only to override it. Empty fails the publish (`scripts/ota/publish.sh` refuses an unpinned CLI) |
| `manifest-url` | `''` | Update server manifest URL for the smoke check after a publish (empty skips it) |

Secrets, all optional: `consumer-token`, `ASC_KEY_ID`, `ASC_ISSUER_ID`, `ASC_KEY_P8_BASE64`, `APP_REVIEW_EMAIL`, `APP_REVIEW_FIRST_NAME`, `APP_REVIEW_LAST_NAME`, `APP_REVIEW_PHONE`, `APP_REVIEW_DEMO_USER`, `APP_REVIEW_DEMO_PASSWORD`, `APP_REVIEW_NOTES`, `PLAY_SERVICE_ACCOUNT_JSON`, `HUAWEI_CLIENT_ID`, `HUAWEI_CLIENT_SECRET`, `OTA_PUBLISH_TOKEN`. The caller grants `contents: write`, `actions: read`, `security-events: write`, `pages: write` and `id-token: write`, the last two even with `web` off: the `web` job declares them, and GitHub checks a called job's permissions before the run starts, skipped or not.

```yaml
# .github/workflows/cd-production.yml
name: CD / Production
on:
  workflow_dispatch:
    inputs:
      tag:
        type: string
        required: true
      action:
        type: choice
        default: release
        options: [release, rollout, halt, resume, complete]
      platforms:
        type: choice
        default: both
        options: [both, ios, android]
      play_rollout_percent:
        type: string
        default: "10"
concurrency:
  group: release
  cancel-in-progress: false
permissions:
  contents: read
jobs:
  production:
    name: Production
    uses: blinkbitcoin/shared-workflows/.github/workflows/publish-production.yml@3ec826bdaf20eaed38774915bd9924ca447c9538 # v0.34.0
    permissions:
      contents: write
      actions: read
      security-events: write
      # The web redeploy's `deploy` job needs these, and a called job can only
      # narrow the caller's token, never widen it. GitHub checks this before the
      # run starts, so they are needed even with `web` off.
      pages: write
      id-token: write
    with:
      tag: ${{ inputs.tag }}
      action: ${{ inputs.action }}
      platforms: ${{ inputs.platforms }}
      play-rollout-percent: ${{ inputs.play_rollout_percent }}
      ios-bundle-id: ${{ vars.IOS_BUNDLE_ID }}
      ios-scheme: ${{ vars.IOS_SCHEME }}
      android-package: ${{ vars.ANDROID_PACKAGE }}
      build-number-offset: ${{ fromJSON(vars.BUILD_NUMBER_OFFSET || '1000') }}
      security-enabled: ${{ vars.SECURITY_ENABLED != 'false' }}
      store-uploads-enabled: ${{ vars.STORE_UPLOADS_ENABLED == 'true' }}
    secrets:
      ASC_KEY_ID: ${{ secrets.ASC_KEY_ID }}
      ASC_ISSUER_ID: ${{ secrets.ASC_ISSUER_ID }}
      ASC_KEY_P8_BASE64: ${{ secrets.ASC_KEY_P8_BASE64 }}
      PLAY_SERVICE_ACCOUNT_JSON: ${{ secrets.PLAY_SERVICE_ACCOUNT_JSON }}
```

### `publish-store-listing.yml`

The store page, not a release, in one call: pushes the consumer's
`fastlane/metadata` tree to App Store Connect and Google Play, or pulls the
consoles' copy back and reports the difference. It uploads no binary, moves no
track and submits nothing for review. One `publish-store.yml` call per platform,
named by the direction ("Push iOS listing"), both gated on
`store-metadata-sync-enabled` so a fresh checkout cannot overwrite a live page
from a mistaken dispatch. The caller keeps the trigger, the concurrency group
(`release`, so a listing edit and a release submission are never open against
the same app) and the secrets.

| Input | Default | Meaning |
| --- | --- | --- |
| `repository`, `ref`, `working-directory`, `linux-runner`, `macos-runner`, `native-cache-version` | (as above) | Passed to every job the pipeline calls |
| `native-stack` | `''` | expo or bare, passed to every native job (empty detects it: expo when package.json has expo and git tracks nothing under ios/, else bare) |
| `fastlane-directory` | `fastlane` | The consumer's fastlane directory relative to working-directory |
| `ios-bundle-id` | (required) | iOS bundle identifier (a Fastfile contract variable) |
| `ios-scheme` | (required) | Xcode scheme |
| `android-package` | (required) | Android application id |
| `app-variant` | `production` | The APP_VARIANT value the lanes run under |
| `direction` | `push` | push writes the consoles from the consumer's tree; pull reports what they hold |
| `platforms` | `both` | Which stores to act on - both, ios or android |
| `dry-run` | `true` | Log every store call and change nothing |
| `stage-environment` | `production` | The GitHub environment the jobs run in (its required reviewers gate a push) |
| `store-metadata-sync-enabled` | `false` | Whether the jobs run at all. Off by default, so a fresh checkout cannot overwrite a live store page from a mistaken dispatch. The lane asserts the same switch itself |
| `ios-metadata-edit-live` | `''` | IOS_METADATA_EDIT_LIVE for the iOS lane - whether the live version's page may be edited |
| `play-metadata-track` | `''` | PLAY_METADATA_TRACK for the Android lane |

Secrets, all optional: `consumer-token`, `ASC_KEY_ID`, `ASC_ISSUER_ID`, `ASC_KEY_P8_BASE64`, `APP_REVIEW_EMAIL`, `APP_REVIEW_FIRST_NAME`, `APP_REVIEW_LAST_NAME`, `APP_REVIEW_PHONE`, `APP_REVIEW_DEMO_USER`, `APP_REVIEW_DEMO_PASSWORD`, `APP_REVIEW_NOTES`, `PLAY_SERVICE_ACCOUNT_JSON`. The caller grants `contents: read`.

```yaml
# .github/workflows/cd-store-listing.yml
name: CD / Store listing
on:
  workflow_dispatch:
    inputs:
      direction:
        type: choice
        default: push
        options: [push, pull]
      platforms:
        type: choice
        default: both
        options: [both, ios, android]
      dry_run:
        type: boolean
        default: true
concurrency:
  group: release
  cancel-in-progress: false
permissions:
  contents: read
jobs:
  listing:
    name: Store listing
    uses: blinkbitcoin/shared-workflows/.github/workflows/publish-store-listing.yml@3ec826bdaf20eaed38774915bd9924ca447c9538 # v0.34.0
    permissions:
      contents: read
    with:
      direction: ${{ inputs.direction }}
      platforms: ${{ inputs.platforms }}
      dry-run: ${{ inputs.dry_run }}
      ios-bundle-id: ${{ vars.IOS_BUNDLE_ID }}
      ios-scheme: ${{ vars.IOS_SCHEME }}
      android-package: ${{ vars.ANDROID_PACKAGE }}
      store-metadata-sync-enabled: ${{ vars.STORE_METADATA_SYNC_ENABLED == 'true' }}
    secrets:
      ASC_KEY_ID: ${{ secrets.ASC_KEY_ID }}
      ASC_ISSUER_ID: ${{ secrets.ASC_ISSUER_ID }}
      ASC_KEY_P8_BASE64: ${{ secrets.ASC_KEY_P8_BASE64 }}
      PLAY_SERVICE_ACCOUNT_JSON: ${{ secrets.PLAY_SERVICE_ACCOUNT_JSON }}
```

## Script contract

Every toggle above calls `scripts/checks/run-script.sh NAME`, which does
`pnpm run NAME` when `package.json` has that script, else `pnpm exec NAME`
when `node_modules/.bin/NAME` exists, else fails with a message pointing back
to this doc. `commits` has its own small wrapper that shells out to commitlint
directly — its consumer-facing name is not configurable.

Every name follows one scheme: a gate's toggle is its stem (`types`), its
package script is `check:<stem>` (`check:types`), and the make target that runs
it locally is `check-<stem>` (`check-types`). Generators are `gen:<stem>`.

**Your script wins.** Five gates — `check:generated`, `check:expo-health`,
`check:audit`, `check:ci` and `check:secrets` — go through
`scripts/checks/run-consumer-or.sh NAME FALLBACK`: it runs your `NAME` script
when you ship one, and this repo's own implementation when you do not. Which
branch it took is in the run log. A `package.json` that does not parse fails
the step with an annotation naming the file and the parse error, here and in
every other check that asks which scripts or dependencies you have; it is never
read as "no such script". No `package.json` at all is read that way.

That seam exists because the two implementations had already drifted. `audit.sh`
ran `pnpm audit` while the template's `check:audit` also checks lockfile
provenance, so that half ran on developer machines and in no CI job.
`checks/generated.sh` catches an untracked new catalog where the template's
script, a bare `git diff`, did not. It compares with the working tree as it was
just before the generator ran, not with HEAD, so up-to-date output you have not
committed yet passes locally; in CI the two are the same. And the Expo health
check ran `expo-doctor` alone, and went red on an Expo patch published the same
day, where the template's script reported SDK drift as a warning and let
Expo doctor's other checks decide. The fallback now does exactly that, and
`@blinkbitcoin/app-tooling` ships it as `checks/expo-health.sh`, so a consumer's
`check:expo-health` can be that one script.

A gate you define and the gate CI runs have to be the same gate, or a green
`make check` is a claim about coverage CI does not have.

The scripts this family calls, and the template's copy of each once it adopts
these names:

| Script name | Called by | In the template |
| --- | --- | --- |
| `check:types` | `check.yml` (`types`) | yes (`node node_modules/@typescript/native/bin/tsc --noEmit`, TypeScript 7) |
| `check:lint` | `check.yml` (`lint`) | yes |
| `check:format` | `check.yml` (`format`) | yes |
| `check:unused` | `check.yml` (`unused`) | yes (`knip`). A script named for the stem, not the tool: a `package.json` script literally named `knip` fails `expo-doctor`'s package.json check |
| `check:spell` | `check.yml` (`spell`) | yes (`typos`) |
| `check:docs` | `check.yml` (`docs` toggle, on by default) | yes (`make check-docs`) — the consumer owns what "docs are in order" means; this family only decides when to ask |
| `check:generated` | `check.yml` (`generated` toggle, off by default) — preferred over `scripts/checks/generated.sh` | yes |
| `gen:i18n`, `gen:graphql` | `scripts/checks/generated.sh`, the fallback when a consumer ships no `check:generated`; each is run when present | yes |
| `check:expo-health` | `check.yml` (`expo-health` toggle) — preferred over `scripts/checks/expo-health.sh` | yes (the package's `checks/expo-health.sh`: SDK drift as a warning, then expo-doctor) |
| `check:audit` | `check.yml` (`audit` toggle) — preferred over `scripts/checks/audit.sh` | yes (`pnpm audit --prod` + lockfile provenance) |
| `check:ci` | `check.yml` (`ci` toggle) — preferred over `scripts/ci/check-ci.sh` | yes (`make check-ci`) |
| `check:secrets` | `check.yml` (`secrets` toggle) — preferred over `scripts/checks/secrets.sh` | yes (`make check-secrets`) |
| commitlint binary | `scripts/checks/commits.sh` (`commits` toggle, `pr-title.yml`) | n/a — `pnpm exec commitlint` when `@commitlint/cli` is a devDependency (it is), else `npx` with a pinned fallback config |
| `test` | `test-unit.yml` (`unit-script`, used when `coverage: false`) | yes |
| `test:coverage` | `test-unit.yml` (`coverage-script`, default path) | yes |
| `test:scripts` | `test-unit.yml` (`scripts-script`) | yes |
| `build:web` | `build-web.yml` (`build-script`) | yes |
| `check:licenses` | `check.yml` (`licenses` toggle, on by default) | yes |
| `check:prebuild` | `check.yml` (`prebuild` toggle, **off** by default) | yes — expensive, so the template does not enable the toggle |
| `test:app` | `check.yml` (`app-suites` toggle, off by default) | **opt-in** — `test-app` from the package; the template takes it with the toggle |
| `check:release` | `check.yml` (`release` toggle, off by default) | **opt-in** — only a consumer with a release setup ships it; the toggle stays `false` otherwise |
| `gen:badges` | `publish-badges.yml` (`badges-script`, empty by default) | **opt-in** — only for a consumer that draws its own badges and names the script in `badges-script`; by default `publish-badges.yml` renders with the package's `gen-badges` |
| `test:e2e:web` | `build-web.yml` (`e2e-script`) | yes (`bash scripts/e2e/web.sh`, which honors `PLAYWRIGHT_SKIP_EXPORT` — see [the web build / E2E contract](#the-web-build--e2e-contract)) |

The bundle scan is not a `check.yml` gate: `check-security.yml`'s `bundle` job
owns it. The template's other scripts (`fix:lint`, `fix:format`,
`test:e2e:ios`, `test:e2e:android`, ...) are local conveniences no workflow
here calls; the two E2E ones run the package's copies of the suite runners
([Running the suite on a laptop](#running-the-suite-on-a-laptop)). `fix:lint`
has a shared command all the same, which fixes with both linters the way
`check:lint` checks with both, on the same paths and with the same flags:
`biome check --write . && oxlint --fix --deny-warnings .` (oxlint's `--fix`
applies what it can fix and reports the rest). sync-tooling gives it to an app
whose own `fix:lint` ran ESLint or Prettier (`SHARED_FIX_SCRIPTS` in
`src/lib/sync-scripts.mts`), and leaves any other `fix:lint` alone.

## The web build / E2E contract

`build-web.yml`'s `build` job exports once (`build-script`) and uploads the result
as the `web-dist` artifact; the `e2e` job downloads that same artifact
into `output-directory` and runs `e2e-script` with `PLAYWRIGHT_SKIP_EXPORT=1` set in
its environment — **the point is to test the exact bytes that would be
deployed**, not a second, possibly-different export. This means the
consumer's `test:e2e:web` script must check that variable and skip its own
export when it's set:

The template implements this in `scripts/e2e/web.sh` (wired up as
`"test:e2e:web": "bash scripts/e2e/web.sh"`), which is the shape to copy —
a shell script rather than a one-liner, so the branch stays readable and the
extra arguments still pass through:

```bash
# scripts/e2e/web.sh
set -euo pipefail
cd "$(dirname "$0")/../.."

if [ -n "${PLAYWRIGHT_SKIP_EXPORT:-}" ]; then
  echo "PLAYWRIGHT_SKIP_EXPORT set - testing the existing dist/ export"
else
  pnpm build:web --dev
fi

exec pnpm exec playwright test "$@"
```

Skip the export unconditionally when the variable is set — including locally,
where `dist/` may be stale — rather than trying to be clever about freshness:
`build-web.yml` guarantees the artifact it downloads is the one its own `build` job
just produced.

The suite's preview server is the package's `serve-dist` program, which serves
the export the way GitHub Pages does: under `EXPO_PUBLIC_BASE_URL`, `/settings`
from `settings.html`, and `404.html` with a 404 for a path with no file. It
listens on `WEB_PREVIEW_PORT` and serves `dist/` in the current directory (or
the directory it is given). The `expo/playwright` preset starts it; a
configuration of your own names it as its web server's `command:
'pnpm exec serve-dist'`. A copy of it in your repository is a
`no-copy.serve-dist` failure in the [contract check](#no-copies-of-this-family).

## The E2E hooks contract

**The mock API needs no hook.** Pass `mock-api-command` (for the template,
`pnpm dev:api`) and `test-e2e.yml` starts it in the background right after Metro
on both platforms, waits until it answers HTTP on `mock-api-port` (any status is
an answer, so no health route is needed; a server that never comes up fails the
step with the tail of its own log), and stops it after the suite, pass or fail.
The command runs in your working directory with `MOCK_API_PORT` set, and in its
own process group, so the package manager's child is stopped with it. The hooks
below are for anything else an app needs around the suite.

### Running beside other jobs on a self-hosted Mac

Several runners on one Mac each move Metro and the mock API by their own
`WORKFLOWS_PORT_OFFSET` (runner `i` adds `100 * (i - 1)`, so 8082, 8182, ...).
The `.app` is built in another job, maybe on another runner, so it cannot carry
the port: the iOS app is told it at launch instead. `app-launch.sh` passes
`-WORKFLOWS_MOCK_API_PORT <port>` (when the mock API is on) and
`-WORKFLOWS_METRO_PORT <port>` as launch arguments, which land in
`NSUserDefaults`, and React Native's `Settings` reads them on iOS with no extra
library. Read the port there, falling back to the address the build has:

```ts
import { Platform, Settings } from 'react-native'

const port = Platform.OS === 'ios' ? Settings.get('WORKFLOWS_MOCK_API_PORT') : undefined
export const apiUrl = port ? `http://localhost:${port}` : process.env.EXPO_PUBLIC_API_URL
```

A flow that relaunches the app forwards the same value, which the suite passes
to Maestro as a variable (with `WORKFLOWS_METRO_PORT`; empty when the mock API
is off, so the app falls back as above):
`- launchApp: { arguments: { WORKFLOWS_MOCK_API_PORT: ${WORKFLOWS_MOCK_API_PORT} } }`.
A dev client opened by deep link gets no launch arguments (its URL carries
Metro's port), so a flow launching it is what passes the mock API port. A
debug app launched plainly, bare or Expo without the dev client, is also given
`-RCT_jsLocation localhost:<Metro port>`, which React Native's
`RCTBundleURLProvider` reads as the packager's address, so it loads its bundle
from this job's Metro and not from port 8081. A flow that relaunches it passes
only the arguments it names, so the relaunched app has no `-RCT_jsLocation`;
a bare app's first flow keeps the runner's launch with
`- launchApp: { stopApp: false }` instead, as `react-native-mobile-template-bare`'s
`.maestro/flows/00-launch.yaml` does. On Android, `app-launch.sh`
points a debug build at the moved Metro through its `debug_http_host`
preference (at 10.0.2.2 on an emulator), as it does for a checkout's own port,
and each moved port is reversed onto itself. No reverse maps a base port the
APK calls onto a moved one, since an emulator asks for Metro at 10.0.2.2, which
`adb reverse` never sees, so an Android app reaches a moved mock API only
through the port a flow's `launchApp` arguments give it.

A self-hosted Linux machine with several runners (`setup-linux-runner`) moves
the ports by the same offset, so this holds for its Android jobs too.

So an app on a self-hosted Mac or Linux machine with several runners must take
the ports it is told: read `WORKFLOWS_MOCK_API_PORT` with `Settings.get` on iOS
as above, and on both platforms have every flow's `launchApp` pass
`${WORKFLOWS_MOCK_API_PORT}` on. An app that does none of this works only where
the offset is 0: on hosted runners, on runner 1, and on a machine set up with
`--runners 1`. On runner 2 and up it fails even with no other job running: its
mock API listens on 8182 or above while the app calls the 8082 its build holds
(an Expo app's Release bundle bakes it in), so every flow that needs the API
fails, and when runner 1 runs a job at the same time the app reaches runner 1's
mock API instead. Until it reads the port, run its E2E jobs on hosted runners
or on a one-runner machine ([runners](runners.md)).

`e2e-setup-script` / `e2e-teardown-script` are **consumer-relative file
paths**, not package.json script names, run via `bash` by
`scripts/e2e/run-hook.sh`:

- Setup runs once, right after `metro-start.sh` and before `metro-wait.sh`
  (both the iOS and the Android job); a **non-empty but missing path is
  fatal** (fails the job before the suite even attempts to run) — an empty
  string (`''`, the default) skips the step entirely.
- Teardown runs with `if: always()`, after the suite (pass or fail) and, on
  iOS, after the screen recording stops. On **both** platforms it is a normal
  workflow step on the runner host, not something the emulator-side script
  does: a host-side mock API has to be stopped on the host, and Android's
  suite runs inside `ReactiveCircus/android-emulator-runner`'s `script:`.
  (`ios-maestro.sh`/`android-maestro.sh` also honour the `WORKFLOWS_E2E_SETUP_SCRIPT`
  / `WORKFLOWS_E2E_TEARDOWN_SCRIPT` env variables, but nothing in CI sets those —
  they are the local-run path. Setting both the env var and the workflow input
  runs the hook twice.)
- `self-smoke.yml` passes neither hook: it starts the template's mock
  GraphQL API with `mock-api-command: pnpm dev:api` instead, and the bare
  test app's (`react-native-mobile-template-bare`) mock API the same way. The `ci.yml`
  caller above passes `scripts/e2e/ci-mock-api-up.sh` /
  `scripts/e2e/ci-mock-api-down.sh`, two scripts the template ships.
  A consumer that does not ship them must leave both inputs empty, or
  `test-e2e.yml` fails at the setup step (a non-empty but missing path is fatal).

### Running the suite on a laptop

`@blinkbitcoin/app-tooling` ships byte-identical copies of the scripts
`test-e2e.yml` runs on the device (`e2e/ios-maestro.sh`, `android-maestro.sh`,
`app-launch.sh`, `ios-simulator.sh`, `android-emulator.sh`,
`collect-forensics.sh`, `maestro-bound.sh`, `maestro-suite.sh`, `wait-for-http.sh`, with `lib/e2e-env.sh`, the
`lib/shared-env.sh` and `lib/e2e-*.sh` files it sources, and
`lib/expo-config.sh`), so a local run launches the app and runs the flows the
way CI does: the same deep link, the same retry, the same check that flows ran.
From the app's root, with the app built and installed and Metro running:

```bash
e2e=node_modules/@blinkbitcoin/app-tooling/e2e
bash $e2e/ios-simulator.sh pick && bash $e2e/app-launch.sh ios && bash $e2e/ios-maestro.sh [maestro arguments]
bash $e2e/android-maestro.sh [maestro arguments]   # installs the debug APK, reverses the ports, launches, runs
```

- **Ports and hooks** come from the environment (the table in
  `scripts/e2e/README.md`): `WORKFLOWS_METRO_PORT`, `WORKFLOWS_MOCK_API_PORT`,
  each moved by `WORKFLOWS_PORT_OFFSET` (default 0), and `WORKFLOWS_E2E_SETUP_SCRIPT` / `WORKFLOWS_E2E_TEARDOWN_SCRIPT` for what
  your app needs around the suite (the template waits for its mock API). An app
  that derives its ports exports them first; the template's
  `scripts/e2e/maestro.sh` does exactly that and nothing else.
- **Metro you started yourself** writes no `metro.log`. When Metro answers on
  `WORKFLOWS_METRO_PORT`, `app-launch.sh` opens the deep link and leaves the
  proof that the app is up to the suite's first flow; with nothing answering it
  fails as it does in CI.
- **Extra arguments** go to `maestro test` last (`--include-tags smoke`).
- **Output** lands in `WORKFLOWS_OUT` (`${RUNNER_TEMP:-/tmp}/workflows`):
  the junit report, Maestro's debug output and, on Android, the recording and
  forensics. `android-maestro.sh` also quiets the emulator (animations off),
  as CI does.
- **Tools:** `maestro`, `jq` (`ios-simulator.sh pick`) and `node` (the
  stack resolver). The app id and scheme come from the native stack (see
  [Expo or bare](#expo-or-bare)) unless `WORKFLOWS_APP_ID` is set: `yq` with
  `pnpm` for `expo config`, nothing more for a bare app.

A copy of the runners in your repository is a `no-copy.e2e-suite` failure in
the [contract check](#no-copies-of-this-family).

## iOS opt-in

iOS E2E defaults to `false` in `test-e2e.yml` because macOS GitHub-hosted runners
bill at 10x on a private repo, and nothing on a public one. Two independent ways to opt in per the `ci.yml` example above:

- Set the repo variable `E2E_IOS=true` to run iOS on every push to `main` (and
  every manual run). The example keeps it off PRs even then: iOS takes about
  three times as long as Android, and a PR would otherwise wait for it.
- Add the `e2e:ios` label to a PR to run it on that PR, with or without the
  variable (needs `pull_request: types: [..., labeled]` in the caller so the
  label itself triggers a run). A new repo has no such label; create it once
  with `gh label create e2e:ios --description "Run the iOS E2E suite on this PR"`.

To run iOS on every PR as well, drop the `github.event_name != 'pull_request'`
term from the example's `ios:` expression.

`macos-runner` reads the repo variable `WORKFLOWS_MACOS_RUNNER` when set
(`vars.WORKFLOWS_MACOS_RUNNER || 'xcode-27'`), falling back to `xcode-27`, the GitHub-hosted image with the Xcode this family pins (see [Platform versions](#platform-versions)) —
`WORKFLOWS_MACOS_RUNNER` is a convention documented here and in `docs/runners.md`,
not an input any workflow defaults on its own.

`linux-runner` moves the Android jobs the same way: the example passes
`${{ vars.WORKFLOWS_LINUX_RUNNER || 'ubuntu-latest' }}`, so they run on
`ubuntu-latest` until the repository variable `WORKFLOWS_LINUX_RUNNER` names
the label of a self-hosted Linux machine (set up with `setup-linux-runner`,
[`docs/runners.md`](runners.md), "Self-hosted Linux runner"). Like
`WORKFLOWS_MACOS_RUNNER`, it is a convention of the caller, not a default of
any workflow. It names the runner of both Android jobs, the APK build and the emulator suite.
A machine set up with `--no-android-e2e` carries the label `no-android-e2e`
and can run no emulator: never point this workflow at it, so a self-hosted
value of `WORKFLOWS_LINUX_RUNNER` must not be a `no-android-e2e` runner.

## Platform versions

Every app of this family is built with the latest stable Xcode, iOS SDK and
Android SDK, and supports the latest iOS major only. The stores require the
build half: App Store Connect refuses an upload built with an older Xcode and
iOS SDK, and Google Play refuses an update that targets an older Android SDK.
The minimum iOS is this family's own choice, because the apps use what only
the latest iOS has. Each app keeps its own Android `minSdk`.

The versions live in one place, `platforms` in
[`packages/app-tooling/versions.json`](../packages/app-tooling/versions.json),
and every part reads them from there:

| Key | Value | Held by |
| --- | --- | --- |
| `ios.runner` | `xcode-27` | The `macos-runner` default of every workflow, and the fallback in a caller (`vars.WORKFLOWS_MACOS_RUNNER \|\| 'xcode-27'`) |
| `ios.xcode` | `27.2` | `select-xcode.sh` in every iOS job (an empty `xcode-version` takes it, never the image's default); `setup/ios.sh` and the doctor on a Mac; `verify-ios` (`DTXcode`) |
| `ios.sdk` | `27.2` | The iOS E2E simulator's runtime, and `setup/ios.sh`; `verify-ios` (`DTPlatformVersion`) |
| `ios.deploymentTarget` | `27.0` | `withPlatformVersions` (Expo), the Podfile and Xcode project (bare); `verify-ios` (`MinimumOSVersion`) |
| `android.compileSdk`, `android.targetSdk` | `37` | `withPlatformVersions` (Expo), `android/build.gradle` (bare); `verify-android` (the APK's badging) |
| `android.compileSdkPlatform`, `android.buildTools` | `37.0`, `37.0.0` | `setup/android.sh` installs them; `withPlatformVersions` sets the build-tools |
| `android.emulatorApiLevel` | `37.0` | The E2E emulator (`default`, x86_64) and the one `setup/android.sh` creates |

A release build below any of these fails `verify-ios` or `verify-android`
before it reaches a store. A build with a newer value passes: each check is a
floor, not an exact match.

An Expo app applies the platform versions in its configuration, through the `expo/platform-versions`
preset and the `expo-build-properties` config plugin, which `sync-tooling`
installs (`package-dep.expo-build-properties` in the contract):

```ts
// app.config.ts
import type { ConfigContext, ExpoConfig } from 'expo/config';
import { withPlatformVersions } from '@blinkbitcoin/app-tooling/expo/platform-versions';

export default ({ config }: ConfigContext): ExpoConfig => withPlatformVersions({ ...config, name: 'App', slug: 'app' });
```

`withPlatformVersions` sets `ios.deploymentTarget` and merges the Android SDK and
`ios.enableSceneSupport` into the app's own `expo-build-properties` entry, if
it has one, keeping its other options. A value of the app's own may be higher
than the shared version, never lower: a lower one is an error naming its
`versions.json` key. The scene
support is the UIKit scene lifecycle, without which an app built with the iOS 27
SDK does not launch; Expo 58 has it built in, and the option then does nothing.
`sync-tooling` cannot rewrite a program, so an `app.config` that does not call
`withPlatformVersions` is a step it names and fails on.

A bare app keeps its native projects in git, and `sync-tooling` raises the platform versions
there: `compileSdkVersion`, `targetSdkVersion` and `buildToolsVersion` in
`android/build.gradle`, `platform :ios` in the Podfile, and every
`IPHONEOS_DEPLOYMENT_TARGET` in the Xcode project, never lowering one. Moving
the React Native entry point from the AppDelegate to a SceneDelegate, with
`UIApplicationSceneManifest` in `Info.plist`, is native code: `sync-tooling`
names each `Info.plist` without it and fails until it is there (React Native
0.88 supports one scene).

When Apple or Google ships a new stable release, the versions move in one change
here: `versions.json`, then `node scripts/self/render-versions.mjs --write`, and
`make check-version-pins` fails on any default or copy left behind (the runner
label, the doctor's Xcode minimum, the caller fixture). Apps take it with the
next `fix-tooling-pin`, whose `sync-tooling` run raises a bare app's files; the
runner images list what each label holds
([actions/runner-images](https://github.com/actions/runner-images)).

## Expo or bare

The native workflows — `test-e2e.yml`, `build-prepare.yml`, `build-ios.yml` and
`build-android.yml` — build either kind of app. Each takes a `native-stack`
input, and resolves it by the rule in
[Expo or bare React Native](#expo-or-bare-react-native): the input when it is
set (`expo` or `bare`; anything else fails), else `expo` when `package.json`
depends on `expo` and git tracks no `ios/`, else `bare`. The rule is one module,
`packages/app-tooling/src/lib/native-stack.mts`; every native step asks it through
`scripts/lib/native-stack.sh`, which then runs that stack's own script under
`scripts/native/expo/` or `scripts/native/bare/`. The step's log names the
stack and why. Leave the input empty when detection is right; pass it when it
is not, or to keep an app on its path whatever its dependencies say later.

| Step | `expo` | `bare` |
| --- | --- | --- |
| Prebuild (`prebuild.sh`) | `expo prebuild --clean --no-install` for the platform | Nothing is generated; fails, with the fix,<br>unless `ios/` or `android/` is there and tracked by git |
| Identifiers (`app-config.sh`) | `expo config`: `ios.bundleIdentifier`, `android.package`, `scheme`,<br>and the Xcode scheme from the generated `ios/*.xcworkspace` | The committed projects: `xcodebuild -showBuildSettings -json`, else the `project.pbxproj`;<br>`applicationId` in `android/app/build.gradle(.kts)`, plus the debug build type's `applicationIdSuffix`<br>for the E2E build (a debug one); the URL scheme from `Info.plist` or the `AndroidManifest.xml`<br>(empty when there is none); the single `ios/*.xcworkspace`. The `ios-bundle-id`, `android-package`<br>and `ios-scheme` inputs win on both stacks, wherever a workflow takes them |
| Metro (`metro-start.sh`) | `expo start --port N`, `--dev-client` when `dev-client` is on | `react-native start --port N`; the same log, pid and process group |
| Bundle prewarm (`metro-wait.sh`) | The manifest's `launchAsset` | `index.bundle` for the platform |
| Launch (`app-launch.sh`) | The `expo-development-client` deep link, or a plain launch | A plain launch: pass `dev-client: false`, as a bare app has no dev-client launcher |
| Fingerprint (`fingerprint.sh`) | `@expo/fingerprint` | sha256 over the tracked `ios/` (or `android/`) files, `pnpm-lock.yaml`<br>and the `native-extra-globs` matches; the same `fingerprint-ios` / `fingerprint-android` outputs<br>and `build-info.json` fields |
| Native cache key (`native-hash.sh`) | Lockfile versions and the config, plugin and patch files | The same, plus every tracked file under `ios/` and `android/` |

Both stacks need pnpm and mise: the workflows install the toolchain from your
`.mise.toml` and read `pnpm-lock.yaml` before any install. Each job installs
only the tools it uses: Java only where Android is built or tested, Maestro runs
or `apksigner` reads a release APK, and Ruby from ruby/setup-ruby where a lane
or CocoaPods needs it, never mise's copy; and the security scanners
(`osv-scanner`, `semgrep` and `"pypi:mobsfscan"`, keyed exactly so in `[tools]`)
only in the `check-security.yml` jobs that run them (`"pypi:mobsfscan"` needs mise 2026.9.7 or newer). Keep both pinned in `.mise.toml`
anyway: the Ruby version is read from it. The lanes run from a
root `fastlane/` by default; a Fastfile elsewhere is the `fastlane-directory`
input, which `build-ios.yml`, `build-android.yml`, `publish-store.yml`,
`build-prepare.yml` and `pr-store-notes.yml` take. fastlane itself only finds a
directory named `fastlane` (or `.fastlane`) beside its working directory, so the
lanes run from the directory that contains it: `mobile/fastlane` works,
`mobile/lanes` is refused with the fix. The store notes and the verify lanes'
metadata check read `<fastlane-directory>/metadata` too, and the contract check
looks for the Fastfile and the lanes there, under the callers' `working-directory`.
The [store-release](#the-store-release-plugin) skills run on a laptop, outside the
workflows, and read the same directory from the `FASTLANE_DIRECTORY` environment
variable (relative to the repository root): an app whose Fastfile is not in the
root `fastlane/` sets both, the input in its callers and the variable where the
skills run.

A bare app's callers, as `test/fixtures/consumer-bare/` holds them:

```yaml
# .github/workflows/ci.yml
name: CI
on:
  push:
    branches: [main]
  pull_request:
    types: [opened, synchronize, reopened, labeled]
  workflow_dispatch:
permissions:
  contents: read
concurrency:
  group: ci-${{ github.ref }}
  cancel-in-progress: ${{ github.ref != 'refs/heads/main' }}
jobs:
  checks:
    name: Checks
    uses: blinkbitcoin/shared-workflows/.github/workflows/check.yml@3ec826bdaf20eaed38774915bd9924ca447c9538 # v0.34.0
    with:
      # The contract rows and the Expo health gate follow the stack; the gate
      # passes with a notice on a bare app.
      native-stack: bare
  unit:
    name: Unit
    needs: checks
    if: ${{ needs.checks.outputs.unit-changed != 'false' }}
    uses: blinkbitcoin/shared-workflows/.github/workflows/test-unit.yml@3ec826bdaf20eaed38774915bd9924ca447c9538 # v0.34.0
  e2e:
    name: E2E
    needs: [checks, unit]
    if: >-
      !cancelled() &&
      needs.checks.result == 'success' &&
      contains(fromJSON('["success", "skipped"]'), needs.unit.result) &&
      needs.checks.outputs.e2e-changed != 'false'
    uses: blinkbitcoin/shared-workflows/.github/workflows/test-e2e.yml@3ec826bdaf20eaed38774915bd9924ca447c9538 # v0.34.0
    with:
      # Detected anyway (no expo dependency, ios/ committed); saying it keeps
      # an app that later adds an expo package on the bare path.
      native-stack: bare
      # No dev-client launcher in a bare app: it is launched plainly and loads
      # index.bundle from the `react-native start` Metro.
      dev-client: false
      ios: ${{ (github.event_name != 'pull_request' && vars.E2E_IOS == 'true') || contains(github.event.pull_request.labels.*.name, 'e2e:ios') }}
      macos-runner: ${{ vars.WORKFLOWS_MACOS_RUNNER || 'xcode-27' }}
      linux-runner: ${{ vars.WORKFLOWS_LINUX_RUNNER || 'ubuntu-latest' }}
```

```yaml
# .github/workflows/cd-internal.yml
name: CD / Internal
on:
  push:
    branches: [main]
  workflow_dispatch:
permissions:
  contents: read
concurrency:
  group: cd-internal
  cancel-in-progress: false
jobs:
  prepare:
    name: Prepare
    uses: blinkbitcoin/shared-workflows/.github/workflows/build-prepare.yml@3ec826bdaf20eaed38774915bd9924ca447c9538 # v0.34.0
    permissions:
      contents: read
      actions: read
    with:
      native-stack: bare
      require-green-workflow: ci.yml
  ios:
    name: iOS
    needs: prepare
    uses: blinkbitcoin/shared-workflows/.github/workflows/build-ios.yml@3ec826bdaf20eaed38774915bd9924ca447c9538 # v0.34.0
    with:
      native-stack: bare
      version: ${{ needs.prepare.outputs.version }}
      build-number: ${{ needs.prepare.outputs.build-number }}
      ios-bundle-id: ${{ vars.IOS_BUNDLE_ID }}
      ios-scheme: ${{ vars.IOS_SCHEME }}
      android-package: ${{ vars.ANDROID_PACKAGE }}
      # Unsigned until the store credentials exist; then pass them as secrets.
      ios-signing-enabled: false
  android:
    name: Android
    needs: prepare
    uses: blinkbitcoin/shared-workflows/.github/workflows/build-android.yml@3ec826bdaf20eaed38774915bd9924ca447c9538 # v0.34.0
    with:
      native-stack: bare
      version: ${{ needs.prepare.outputs.version }}
      build-number: ${{ needs.prepare.outputs.build-number }}
      ios-bundle-id: ${{ vars.IOS_BUNDLE_ID }}
      ios-scheme: ${{ vars.IOS_SCHEME }}
      android-package: ${{ vars.ANDROID_PACKAGE }}
      android-signing-enabled: false
```

### A bare app's E2E build

The `e2e` job above passes all a bare app needs: `native-stack: bare` and
`dev-client: false`. Android runs by default; iOS only when its `ios:`
expression turns it on ([iOS opt-in](#ios-opt-in)). With no dev-client launcher the app is launched plainly,
and its debug build loads `index.bundle` from the `react-native start` Metro.
So the first flow has no launcher or dev menu to get past: it keeps the launch
the runner made and waits for the first screen, generously, since the first
bundle comes from Metro on a cold emulator:

```yaml
# .maestro/flows/00-launch.yaml
appId: ${APP_ID}
tags: [smoke]
---
# The runner installed and launched the debug build; stopApp: false keeps that launch.
- launchApp:
    stopApp: false
# LogBox, in a debug build only, can cover the screen with a warning.
- tapOn:
    text: 'Dismiss'
    optional: true
- extendedWaitUntil:
    visible: 'Get started' # what your first screen shows
    timeout: 180000
```

`test-e2e.yml` builds one debug APK, `android/app/build/outputs/apk/debug/app-debug.apk`,
and caches, uploads and installs that file. An Expo prebuild writes exactly
that. A bare app whose `android/app/build.gradle` turns ABI splits on writes
`app-<abi>-debug.apk` and `app-universal-debug.apk` instead, and `Build APK`
fails naming the files it found. Turn the splits off for a debug build and keep
them for a release one:

```groovy
// android/app/build.gradle
def enableSeparateBuildPerCPUArchitecture = !gradle.startParameter.taskNames.any { it.toLowerCase().contains("debug") }

android {
    splits {
        abi {
            enable enableSeparateBuildPerCPUArchitecture
            // reset(), include and universalApk as before
        }
    }
}
```

### A bare app's release signing

`build-android.yml`'s `build` lane signs the release build with the upload key
by passing it to Gradle as four properties, and passes none of them on an
unsigned build (`android-signing-enabled: false`):

| Gradle property | From the secret |
| --- | --- |
| `ANDROID_UPLOAD_STORE_FILE` | `ANDROID_UPLOAD_KEYSTORE_BASE64`, decoded to a file on the runner |
| `ANDROID_UPLOAD_STORE_PASSWORD` | `ANDROID_UPLOAD_KEYSTORE_PASSWORD` |
| `ANDROID_UPLOAD_KEY_ALIAS` | `ANDROID_UPLOAD_KEY_ALIAS` |
| `ANDROID_UPLOAD_KEY_PASSWORD` | `ANDROID_UPLOAD_KEY_PASSWORD` |

An Expo app gets the signing config that reads them from its config plugin at
prebuild (the template's `with-android-release-signing`). A bare app commits
its `android/`, so its `android/app/build.gradle` reads them itself. The React
Native template's own release config does not: it signs with the debug
keystore, or with a hard-coded `release.keystore`, which fails the build when
the file is not committed and signs every release with that key when it is.
Read the properties, and fall back to the debug signing config when they are
absent, so the unsigned build still builds and `verify-android` finds the
debug signature it expects there:

```groovy
// android/app/build.gradle
def uploadKeystore = project.findProperty('ANDROID_UPLOAD_STORE_FILE')

android {
    signingConfigs {
        release {
            if (uploadKeystore) {
                storeFile file(uploadKeystore)
                storePassword project.property('ANDROID_UPLOAD_STORE_PASSWORD')
                keyAlias project.property('ANDROID_UPLOAD_KEY_ALIAS')
                keyPassword project.property('ANDROID_UPLOAD_KEY_PASSWORD')
            }
        }
    }
    buildTypes {
        release {
            // No upload key: the debug keystore, which the unsigned tier expects.
            signingConfig uploadKeystore ? signingConfigs.release : signingConfigs.debug
        }
    }
}
```

The contract check's `file-mentions.android-release-signing` row fails a bare
app whose `android/app/build.gradle` (or `build.gradle.kts`) does not mention
all four names, when its callers call `build-android.yml` or
`publish-internal.yml`. It is a textual scan: it finds a name the file never
mentions, and cannot tell whether the release build type uses the config that
reads it. What proves the key is `verify-android`'s `signing-cert` check, once
`ANDROID_UPLOAD_CERT_SHA256` is in `build-android.yml`'s `environment-variables`.

## `.workflows/` ignore list for consumers

Every job self-checks-out this repo into `.workflows/` at `$GITHUB_WORKSPACE/.workflows`
(see `docs/cache-keys.md` and the `setup` action, which also adds `.workflows/` to
`.git/info/exclude` so it never shows up as untracked locally). A consumer's
own local tooling still needs to ignore it explicitly wherever it walks the
whole tree:

| Tool | Where |
| --- | --- |
| Biome | `biome.json` → `files.includes` (or the older `ignore`) with `!**/.workflows` |
| oxlint | `oxlint.config.mts` → `ignorePatterns`, `.workflows/**`. `createOxlintConfig` from the [oxlint preset](#oxlint) below adds it |
| tsconfig | `tsconfig.json` → `exclude`, add `.workflows` |
| knip | `knip.json` → `ignore` (or `project`/`entry` globs that don't reach into it) |
| typos | `typos.toml` → `[files] extend-exclude`, add `.workflows/**` |
| Jest | `jest.config.ts` → `testPathIgnorePatterns`, add `/\.workflows/`. This repo ships its own `*.test.mjs` under `test/`, and a consumer's jest-expo project will collect them and die on `import.meta` - a red Unit job over a file the consumer does not own. `createJestConfig` from the Expo preset below covers it in `testPathIgnorePatterns`, `modulePathIgnorePatterns` and `coveragePathIgnorePatterns`, anchored to `<rootDir>` |
| Metro | `metro.config.js` → `resolver.blockList`, a pattern anchored to the project root. `withSharedMetroConfig` from the Expo preset adds it |
| git | `.gitignore` — not strictly required (`setup` uses `.git/info/exclude`
  instead, which is local-only and never committed), but recommended so a
  local `.workflows/` checkout is ignored by every clone, not just CI's |

The template carries all eight: `biome.json` (`files.includes` →
`"!**/.workflows"`), its lint configuration (`oxlint.config.mts` through the
Expo preset below),
`tsconfig.json` (`exclude` → `".workflows"`), `knip.json` (**the second
answer**: its `project` and `entry` globs are all rooted — `src/**`,
`plugins/**`, `scripts/**/*.mjs` — so none of them reaches into a sibling
directory and there is nothing to exclude), `typos.toml`
(`[files] extend-exclude` → `".workflows/"`),
`jest.config.ts` and `metro.config.js` (both through the Expo presets below; the
contract check accepts a `biome.json`, `oxlint.config.mts` or `jest.config.ts`
that extends or calls its preset) and
`.gitignore` (`/.workflows`). Copy that set when bootstrapping a new consumer —
[`test/fixtures/consumer-min/`](../test/fixtures/consumer-min) carries it along
with every contract script as a no-op, which makes it the smallest repository
that satisfies this contract and the right thing to copy from. The contract
check reports any of the seven you are missing, and skips the ones whose config
file you do not have.

Jest joined the list the day this repo grew its first test files. The lesson
generalises: anything this repo adds under a path a consumer's tooling globs is
a change to the consumer contract, even though no input or output moved.

## Expo presets

[`@blinkbitcoin/app-tooling`](../packages/app-tooling) holds the configuration
every Expo app of this family runs, so an app's own files keep only what is
genuinely its own: under `expo/` the presets only an Expo app uses, under
`presets/` the ones any app extends. They come with the rest of the package, the one
git dependency at the workflows pin that `fix-tooling-pin` moves (see
[One commit everywhere](#one-commit-everywhere)); each is imported as
`@blinkbitcoin/app-tooling/expo/<preset>` or
`@blinkbitcoin/app-tooling/presets/<preset>`.

Every tool a preset names is an optional peer dependency the app already has;
nothing is bundled. Below is what each of the template's configuration files
becomes. Each file shown is `packages/app-tooling/test/fixtures/template/<tool>/future.*`,
and that preset's test evaluates it next to a byte-for-byte copy of the
template's file as it was (`today.*`) and compares what the two produce, so the
switch is behaviour-neutral by test, not by reading. oxlint replaces a tool
rather than moving one, so its test holds the preset to the rules the
template's ESLint configuration enabled instead ([oxlint](#oxlint) below). `package.test.mts` fails
when an example here stops being the tested file.

| Template file | Becomes | What changed |
| --- | --- | --- |
| `jest.config.ts` | `createJestConfig({ ... })` with the app's paths | Also deletes `src/test/console.ts`, its test, `src/test/setup.plugins.ts` and `src/test/mocks/` |
| `eslint.config.mjs` | `oxlint.config.mts`: `defineConfig(createOxlintConfig({ ignores }))` | `eslint`, `eslint-config-expo` and `globals` give way to `oxlint` and `eslint-plugin-expo` |
| `biome.json` | `extends` the base, keeps its restricted imports and own overrides | Nothing else |
| `metro.config.js` | `withSharedMetroConfig(getDefaultConfig(__dirname))` | Nothing else |
| `playwright.config.ts` | `defineConfig(createPlaywrightConfig())` | Nothing else |
| `lefthook.yml` | `extends:` the shared hooks, keeps `post-merge` and `post-checkout` | Nothing else |
| `fingerprint.config.js` | `createFingerprintConfig()` | Deletes `.fingerprintignore` |
| `tsconfig.json` | `extends` Expo's base and this one, keeps its paths | Nothing else |
| `commitlint.config.mjs` | `extends` the base, keeps the scope list | Nothing else |

What the template runs is unchanged, and was checked on the template itself as
well as by the tests: with every file below in place, the Jest suite passed at
100% coverage in both projects, the console guard failed a noisy test in each
project and `allowConsole` still allowed a line, `tsc --showConfig` printed the
same configuration and file list, `biome check` read the same files with the
same findings, oxlint found nothing in the template, as ESLint had not (and
matched ESLint elsewhere: [oxlint](#oxlint) below), `commitlint --print-config` the same rules,
`playwright test --list` the same tests, and `@expo/fingerprint` the same hash.

### Jest

```ts
import { createJestConfig } from '@blinkbitcoin/app-tooling/expo/jest';

// Everything generic - the two projects, the ignored directories, the transforms,
// the console guard, the Expo stand-ins and the 100% thresholds - is the
// preset's. This file holds this app's paths.
export default createJestConfig({
  setupFiles: ['<rootDir>/src/test/env.ts'],
  setupFilesAfterEnv: ['<rootDir>/src/test/setup.ts'],
  moduleNameMapper: { '^@/(.*)$': '<rootDir>/src/$1' },
  // Each entry is a claim that the file has no behaviour a test could assert.
  coveragePathIgnorePatterns: [
    // Jest setup files run before instrumentation, so they report 0%.
    '<rootDir>/src/test/(env|setup)\\.ts$',
    // Generated: GraphQL codegen output and the compiled Lingui catalogs.
    '<rootDir>/src/graphql/generated/',
    '<rootDir>/src/i18n/locales/',
    // Zero-statement route re-exports, each pinned by its own test.
    '<rootDir>/src/app/\\(tabs\\)/(index|settings)\\.tsx$',
    '<rootDir>/src/app/\\+native-intent\\.tsx$',
    // The requireNativeModule bindings; modules/*/index.ts is the tested wrapper.
    '<rootDir>/modules/[^/]+/src/',
  ],
});
```

The console guard (`src/test/console.ts`) and the three native stand-ins
(`src/test/mocks/`) move into the package. `createJestConfig` appends the
guard's setup file to both projects, after the app's own, so its `afterEach`
still runs last; the app's `src/test/setup.ts` stops calling
`installConsoleGuard`, and `src/test/setup.plugins.ts`, which did nothing else,
is deleted. A test that allows a line imports `allowConsole` from
`@blinkbitcoin/app-tooling/expo/jest/console`; one that reads a stand-in's store
imports it from `@blinkbitcoin/app-tooling/expo/jest/mocks/<name>` (typed, and the
same module instance Jest maps the native module to). `consoleGuard: false`
leaves the guard out, for an adopting repository whose suites are not silent
yet; `transformPackages` and `testPathIgnorePatterns` extend the generic lists,
and `collectCoverageFrom` replaces the generic one.

The preset runs msw 2 and msw 3 alike, with no change to the app's file. msw 3
breaks under jest-expo in four places, and the app project carries a fix for
each:

| msw 3 under jest-expo | What the preset does |
| --- | --- |
| Its CommonJS build requires `@msw/url`, which ships only ES modules: "Must use import to load ES Module" | `@msw/.*` is in `TRANSFORM_PACKAGES` |
| Its interceptors find a WebAssembly parser with `new URL("./llhttp/llhttp.wasm", import.meta.url)`, and babel-preset-expo turns `import.meta.url` into the bundle's URL, empty under Jest: "Invalid URL" | jest-expo's `.[jt]sx?` transform, its options read from the app's jest-expo and kept, gains a Babel plugin (`expo/jest/import-meta-url.cjs`) that makes `import.meta.url` in a file under `node_modules` that file's own URL. The app's code keeps babel-preset-expo's rewrite |
| Its Node `fetch` interceptor intercepts at the socket instead of replacing `globalThis.fetch`, and jest-expo's `fetch` is Expo's, which opens no socket: no request reaches msw, and Expo fails with "Unsupported BodyInit type" | `moduleNameMapper` maps `@mswjs/interceptors/fetch` to the interceptor's browser build, which replaces `fetch` as msw 2 did. Only when the installed msw is 3's: there is no mapping under msw 2 or without msw. The app's own `moduleNameMapper` comes after it, so the same key overrides it |
| It finishes each request by emitting its response event from a `queueMicrotask` callback, which Jest's fake timers fake, and expo-router's `renderRouter` turns fake timers on: `response:mocked` never fires, every request after the first waits for ever, and a screen test stays on its loading state | `fakeTimers: { doNotFake: ['queueMicrotask'] }` |

The last one changes what fake timers fake for every app, msw or not: Jest
applies the project's `fakeTimers` to a bare `jest.useFakeTimers()` as well, so
a `queueMicrotask` callback is never held back for `jest.runAllTicks()` or
`jest.advanceTimersByTime()`; it runs when the current task ends, as it does
outside a test. jest-expo and msw are read from the working directory, where
Jest and jest-expo run; `appRoot` names another directory.

### oxlint

```ts
// oxlint owns only React and Expo semantic rules; Biome owns the rest. The
// preset holds the split (see docs/quality.md); this file holds this app's paths.
import { createOxlintConfig } from '@blinkbitcoin/app-tooling/presets/oxlint';
import { defineConfig } from 'oxlint';

export default defineConfig(
  createOxlintConfig({
    ignores: ['src/graphql/generated/**', 'src/i18n/locales/**/messages.ts'],
  }),
);
```

oxlint runs the React and Expo rules in place of ESLint, and Biome keeps the
rest, as before. The app installs `oxlint` and `eslint-plugin-expo`, each
pinned exactly (Expo's rules run through oxlint's JavaScript plugin support,
which is still in alpha, and oxlint's port of the React Compiler's rules is
new), and drops `eslint`, `eslint-config-expo` and `globals` (`sync-tooling`
does that, and deletes `eslint.config.*`); pnpm still
installs an `eslint` underneath `eslint-plugin-expo`, which the plugin needs
for itself. Its lint gate runs `oxlint --deny-warnings`, as the shared commit
hook does, over every staged JS/TS file the configuration covers. The file is `.mts` because Node loads one as an ES module whatever
`package.json` says, without the warning an untyped `.ts` gets; oxlint finds
either. The preset imports nothing of oxlint's: oxlint resolves
`eslint-plugin-expo` from the app's file, loads the package's own a11y plugin
from its path in the package, and `defineConfig` is oxlint's own.

The app's own lint choices live in that same file, in two optional options:
`rules`, merged over the preset's (the app's setting for a rule wins), and
`overrides`, appended after the preset's own TypeScript override so they win
where they overlap. Both the commit hook and the lint gate read this file, so
a choice made here applies to both; it is what the Biome base's `rules` and
`overrides` do in `biome.json`. A `rules` that is not an object, an
`overrides` that is not an array, or an override without a `files` array and a
`rules` object throws a `TypeError`.

```ts
import { createOxlintConfig } from '@blinkbitcoin/app-tooling/presets/oxlint';
import { defineConfig } from 'oxlint';

export default defineConfig(
  createOxlintConfig({
    // Merged over the preset's rules: this setting wins, other rules stay.
    rules: { 'no-unused-expressions': 'off' },
    // Appended after the preset's TypeScript override; wins where it overlaps.
    overrides: [{ files: ['**/*.test.tsx'], rules: { 'react/display-name': 'off' } }],
  }),
);
```

#### Accessible names (`a11y/accessible-name`)

One rule in the preset is not ESLint's: `a11y/accessible-name`, an error in
both stacks, from this package's own oxlint JavaScript plugin
(`src/presets/oxlint-a11y.mts`, [ADR 0030](decisions/0030-accessible-names-in-the-oxlint-preset.md)).
It fails on:

- a **control** with no accessible name: a `Pressable`, a `Touchable*`, a
  `Switch`, a `Button` or a `CheckBox`, or any component given `onPress` or
  `onLongPress` (a `Text` with `onPress` is a link with its own text, and
  passes). A control is named by a name prop (`accessibilityLabel`,
  `aria-label`, `accessibilityLabelledBy`, `aria-labelledby`), by a text prop
  (`title`, `text`, `label`), or by visible text inside it: a `Text` with
  content, a string, a call or a tagged template (`t('send')`, `` t`send` ``),
  `children` passed through (`props.children`, `props['children']`), or a
  variable the component declares as such. Each branch of a condition that
  draws something has to carry the text: `{loading ? <Spinner /> : <Text>Send</Text>}`
  leaves the control nameless while it loads;
- a **text input** (`TextInput`, or `@rn-vui`'s `Input`, `ListItem.Input` or
  `SearchBar`) with neither a name prop nor a `placeholder` or `label`;
- an **image** (`Image`, `Svg`, `Icon`, or a component imported from a `.svg`
  file) with no name prop and, on an `Image`, no `alt` (React Native reads
  `Image`'s `alt` as its name since 0.71; an app's own image that passes `alt`
  through goes in `altComponents`), unless a control or a named or hidden element
  around it carries the name, or it sits in a `Text` with text or in an
  `accessible` element with text (`<Text>Rated <Icon name="star" /> 4.5</Text>`):
  React Native makes either one accessibility element, which reads its text.
  An image alone in a plain `View` is still reported.

A name that is empty, blank, `null`, `undefined` or `false` is no name. Props
spread in count when they are passed through (`{...props}`), when they are an
object that sets a name prop or `accessible: false` in every branch, or when
they are the result of one of the app's `labelFunctions`. `*.spec.*`,
`*.test.*` and `*.stories.*` files are skipped.

**A decorative element is marked, not exempted.** `accessible={false}` or
`importantForAccessibility="no"` keeps the element itself from screen readers;
`importantForAccessibility="no-hide-descendants"`,
`accessibilityElementsHidden` or `aria-hidden` keeps it and everything inside
it. A backdrop `Pressable` that only closes a sheet, or an illustration that
says nothing the text beside it does not, is marked so.

The defaults are React Native's and `@rn-vui`'s. The app names its own
components in the `a11y` option; each list is **added** to the default one, so
an app names only what is its own:

```ts
export default defineConfig(
  createOxlintConfig({
    a11y: {
      inputs: ['AmountInput'], // text inputs
      images: ['AppIcon'], // non-text elements that need a name or a decorative mark
      textComponents: ['AppText', 'ListItem.Title'], // render their children as visible text
      // Components that name themselves where they are written: a use needs no name of its own.
      namedComponents: ['Keypad'],
      // Functions whose result, spread into an element's props, carries a name.
      labelFunctions: ['labelledProps'],
    },
  }),
);
```

| Option | Default | What it is |
| --- | --- | --- |
| `controls` | `Pressable`, `TouchableOpacity`, `TouchableHighlight`, `TouchableWithoutFeedback`, `TouchableNativeFeedback`, `Switch`, `Button`, `CheckBox` | always controls |
| `interactionProps` | `onPress`, `onLongPress` | make any other component, bar a text component, a control |
| `inputs` | `TextInput`, `Input`, `ListItem.Input`, `SearchBar` | text inputs |
| `images` | `Image`, `Svg`, `Icon` | non-text elements |
| `imageModules` | `\.svg$` | a regular expression: a component imported from a matching module is an image; replaces the default, `''` for none |
| `textComponents` | `Text` | render their children as visible text |
| `namedComponents` | none | name themselves, checked where they are written |
| `nameProps` | `accessibilityLabel`, `aria-label`, `accessibilityLabelledBy`, `aria-labelledby` | name any element |
| `altComponents` | `Image` | their `alt` prop names them, as React Native's `Image` reads it |
| `textProps` | `title`, `text`, `label` | a control's visible text |
| `inputNameProps` | `placeholder`, `label` | name an input, besides `nameProps` |
| `labelFunctions` | none | their spread result names the element |
| `ignore` | `\.(spec\|test\|stories)\.[cm]?[jt]sx?$` | a regular expression of the files skipped; replaces the default, `''` for none |

An option that is not one of these, a list that is not an array of names, or a
pattern that is not a regular expression throws a `TypeError`. The defaults
are exported as `A11Y_DEFAULT_OPTIONS`. To replace a default list rather than
add to it, set the rule in `rules`
(`'a11y/accessible-name': ['error', { images: ['AppIcon'] }]`): there each list
replaces the default, as the rule itself reads its options. oxlint checks
options set there against the rule's schema, so a list that is not an array of
names, a pattern that is not a string, or an option that is not one stops the
run with `Options validation failed for rule 'a11y/accessible-name'`.

The plugin is named by its absolute path in the installed package, not by a
package name, so oxlint loads it from wherever `@blinkbitcoin/app-tooling` is
installed (a registry or git dependency, a `link:`) and the app installs
nothing for it.

**Adopting it.** The rule came in as a breaking change: an app with unnamed
controls fails its lint gate on the upgrade. Three ways in, from best to last
resort:

1. Name every control, input and image the first run reports, and mark the
   decorative ones. Most findings take one prop.
2. Adopt it file by file: turn it off for the files not yet done in an
   `overrides` entry, and shrink the list as each is fixed; never add to it.

   ```ts
   createOxlintConfig({
     overrides: [{ files: ['src/legacy/**'], rules: { 'a11y/accessible-name': 'off' } }],
   });
   ```

3. Leave it out with `a11y: false`, which drops the plugin and the rule, and
   say in the file why. Remove any `rules` or `overrides` entry that still
   names `a11y/accessible-name` in the same change: with the plugin gone,
   oxlint would stop on every file, so `createOxlintConfig` throws a
   `TypeError` naming the entry.

The preset carries 38 of the 46 rules the template's ESLint configuration
enabled. Its `ESLINT_RULES_NOT_CARRIED` lists the other eight with the reason for each:
`import/no-unresolved` and `import/export` (`tsc` reports both problems),
`react/jsx-uses-react` and `react/jsx-uses-vars` (which only fed ESLint's
unused-variable rule), `react/no-deprecated` (type-aware in oxlint),
`react/require-render-return` (experimental in oxlint, class components only),
and `react-hooks/config` and `react-hooks/gating` (they check the React
Compiler's own options, which no app of the family sets). oxlint's default
`correctness` category is off, so nothing outside those rules and
`a11y/accessible-name` (above) runs. The
preset's test holds both lists to the rules `eslint --print-config` printed
for the template (`test/fixtures/template/oxlint/eslint-rules.txt`). An app's
`nodeFiles` has nowhere to go: no rule the preset enables reads globals.

Before the switch, oxlint 1.95.0 was run beside ESLint 9.39.5 with
eslint-plugin-react-hooks 7.1.1:

| Run | Result |
| --- | --- |
| One deliberate violation per rule | The same findings for every rule, except that `react/display-name` misses an anonymous `export default memo(() => ...)` (it flags the same component assigned to a name) |
| blink-mobile's app code, 1,337 files | 263 of the 295 flagged lines the same (89%), in 3 s against ESLint's 22 s |
| The template | Nothing found by either |

Of the lines that differed in blink-mobile:

- ESLint treats an object with a property named `ref` as a ref and flags every
  read of it (11 lines in one screen); oxlint does not. ESLint's reading is the
  one Babel's React Compiler makes, which matters only to an app that turns the
  compiler on in its build; such an app keeps ESLint's compiler rules beside
  oxlint.
- oxlint finds two impure `new Date()` calls during render that ESLint misses,
  and does not take a parameter named `use` for React's `use()`, as ESLint
  did.
- ESLint alone reports `exhaustive-deps`' "this function makes the
  dependencies change on every render", and oxlint once reported a variable
  used before it was initialised when it was not.

oxlint honours `eslint-disable` comments, but one on a line where oxlint
reports a problem differently stops applying (once in blink-mobile);
`npx @oxlint/migrate --replace-eslint-comments` rewrites them as
`oxlint-disable` comments.

### Biome

```json
{
  "$schema": "https://biomejs.dev/schemas/2.5.11/schema.json",
  "extends": ["@blinkbitcoin/app-tooling/presets/biome"],
  "files": {
    "includes": ["!src/graphql/generated", "!src/i18n/locales/**/messages.ts", "!**/*.po"]
  },
  "linter": {
    "rules": {
      "style": {
        "noRestrictedImports": {
          "level": "error",
          "options": {
            "paths": {
              "expo-secure-store": "Use the typed wrapper in src/lib/secure-store.ts",
              "expo-sqlite/kv-store": "Use src/lib/storage.ts"
            }
          }
        }
      }
    }
  },
  "overrides": [
    {
      "includes": ["src/lib/logger.ts"],
      "linter": { "rules": { "suspicious": { "noConsole": "off" } } }
    },
    {
      "includes": ["src/lib/secure-store.ts", "src/lib/storage.ts"],
      "linter": { "rules": { "style": { "noRestrictedImports": "off" } } }
    },
    {
      "includes": ["src/app/**"],
      "linter": {
        "rules": {
          "style": {
            "noRestrictedImports": {
              "level": "error",
              "options": {
                "paths": {
                  "expo-secure-store": "Use the typed wrapper in src/lib/secure-store.ts",
                  "expo-sqlite/kv-store": "Use src/lib/storage.ts"
                },
                "patterns": [
                  {
                    "group": [
                      "@apollo/client",
                      "@apollo/client/**",
                      "@/graphql/**",
                      "@/services/**",
                      "@/lib/**",
                      "../graphql/**",
                      "../services/**",
                      "../lib/**",
                      "../../graphql/**",
                      "../../services/**",
                      "../../lib/**",
                      "../../../graphql/**",
                      "../../../services/**",
                      "../../../lib/**"
                    ],
                    "message": "Route files only compose screens from src/features and src/components; data access, services and lib wrappers belong behind a feature or component. (src/app/_layout.tsx and src/app/+native-intent.tsx are exempt.)"
                  }
                ]
              }
            }
          }
        }
      }
    },
    {
      "includes": ["src/app/_layout.tsx", "src/app/+native-intent.tsx"],
      "linter": {
        "rules": {
          "style": {
            "noRestrictedImports": {
              "level": "error",
              "options": {
                "paths": {
                  "expo-secure-store": "Use the typed wrapper in src/lib/secure-store.ts",
                  "expo-sqlite/kv-store": "Use src/lib/storage.ts"
                }
              }
            }
          }
        }
      }
    }
  ]
}
```

How Biome 2 applies an `extends` from a package, measured with Biome 2.5.11:

- **`files.includes` in the base resolves against the project root**, the
  directory of the app's `biome.json`, not against `node_modules`. The base's
  `"!**/ios"` excludes the app's `ios/`.
- **Arrays are concatenated, the base's entries first**: `files.includes` and
  `overrides` alike. So the app lists only its extra exclusions, each starting
  with `!`, and never `**` again: a second `**` after the base's exclusions puts
  every excluded path back (Biome's `noBiomeFirstException` rule flags it).
- **Objects merge key by key**, the app's file winning. The app's
  `linter.rules.style.noRestrictedImports` sits beside the base's
  `useImportType` rather than replacing the `style` group.
- **A rule's option arrays are concatenated too** (measured with Biome 2.6.9):
  the base's `noReactNativeRawText` skips `Trans`, and an app that adds
  `"skip": ["AppText"]` skips both.

The base formats Markdown and YAML as well as code. Biome does so by default
from 2.6.2, and the base turns both on itself so a later default cannot switch
them off unnoticed: `markdown.formatter` keeps a paragraph's line breaks as
written (`proseWrap: "preserve"`), and `yaml.formatter` uses single quotes, as
the JavaScript formatter does. Biome pads every Markdown table column to its
widest cell and has no option against it, so `biome format --write .` rewrites
an app's hand-written tables once, and `biome check` fails on a table or YAML
file that is not in that shape.

The base's tooling override (`noConsole` off for `scripts/**`, `plugins/**`,
`mocks/**`, `*.config.*`, `codegen.ts`) therefore comes before the app's
overrides instead of after them, which changes nothing while no app override
names a tooling path. So does its second override, `a11y/noSvgWithoutTitle` off
for `**/*.svg`: an icon file is drawn by the component that imports it, which
is where its accessible label belongs, so a `<title>` in the file itself is not
what a screen reader is given. The rule still holds for an `<svg>` written in a
component. The base pins no `$schema`; the app's file does.

Two kinds of Markdown file need more than the formatter's defaults, and the
base handles both:

- **Front matter.** A skill's `SKILL.md`, and the agent and command files under
  `.claude/`, open with a YAML block between `---` lines. Biome reads that block
  as Markdown unless `markdown.parser.frontmatter` is on (opt-in since 2.6.2,
  when the Markdown parser arrived), and then turns the two `*` in
  `allowed-tools: Bash(make setup:*), Bash(make doctor:*)` into emphasis,
  `Bash(make setup:_)`, which no longer matches a command. The base turns the
  option on, so the block is formatted as YAML (single quotes, nothing else) and
  the Markdown under it as Markdown.
- **Generated changelogs.** release-please writes `CHANGELOG.md` with `*`
  bullets and no blank line before each `###` heading, and rewrites it on every
  release, so the base's last override turns the formatter off for
  `**/CHANGELOG.md`. Biome still lints it.

`biome.test.mts` runs the pinned Biome over both kinds of file.

Biome's Playwright rules apply only to Playwright tests. Biome turns its
`playwright` domain on by itself once `package.json` depends on
`@playwright/test` ([Linter domains](https://biomejs.dev/linter/domains/)), and
then holds every file to it, so a `node:test` file with an `async` `describe`
fails `usePlaywrightValidDescribeCallback`. The base sets
`"playwright": "none"` in `linter.domains` and turns the domain back on
(`"recommended"`) in a third override for `e2e/web/**`, the directory the
Playwright preset's `testDir` defaults to; an override's `linter.domains`
applies over the top level's to the files it includes
([`overrides`](https://biomejs.dev/reference/configuration/#overrides)). An app
that keeps its Playwright tests elsewhere adds its own override for that
directory with the same `linter.domains`.

Biome 2.6 made 59 nursery rules stable (its CHANGELOG, "Promoted 59 nursery
rules to stable groups"), nine of them React or React Native rules. The base
holds them to the split oxlint's section describes, React semantics in oxlint
and nothing in both, and `biome.test.mts` gives the reason for each:

- **Off:** `noComponentHookFactories`, a React Compiler rule and so oxlint's
  side (it also flags a deliberate hook factory such as the template's
  `createStyles`), and `noReactStringRefs`, the same check as oxlint's
  `react/no-string-refs`.
- **On, with `skip: ["Trans"]`:** `noReactNativeRawText`. oxlint has no such
  rule, and `<Trans>` (react-i18next's and Lingui's) renders its text inside
  the parent's `<Text>`. The rule cannot see that a component of the app's own
  renders `<Text>`, so an app adds its text components to `skip` itself; the
  template adds `AppText`.
- **As Biome's recommended set gives them:** the rest, which oxlint does not
  carry (`noJsxNamespace`, `useReactAsyncServerFunction`,
  `useReactNativePlatformComponents`, `noReactNativeDeepImports`;
  `noJsxLeakedDollar` and `noReactNativeLiteralColors` are not recommended).

### Metro

```js
// Expo's default Metro config, plus the shared worktree and .workflows blocks and the web fixes.
const { getDefaultConfig } = require('expo/metro-config');
const { withSharedMetroConfig } = require('@blinkbitcoin/app-tooling/expo/metro');

module.exports = withSharedMetroConfig(getDefaultConfig(__dirname));
```

`withSharedMetroConfig` changes the configuration it is given and returns it:
the worktree block, anchored to `config.projectRoot`, and, unless
`{ web: false }`, the `wasm` asset extension and the web-only `tslib`
resolution. An app with no web target passes `{ web: false }` rather than
deleting lines.

### Playwright

```ts
// WEB ONLY
// The web suite against the exported site and the mock API. Ports and base
// path come from the environment `make test-e2e-web` exports.
import { createPlaywrightConfig } from '@blinkbitcoin/app-tooling/expo/playwright';
import { defineConfig } from '@playwright/test';

export default defineConfig(createPlaywrightConfig({ mockApiCommand: 'pnpm dev:api' }));
```

`createPlaywrightConfig` reads `WEB_PREVIEW_PORT`, `EXPO_PUBLIC_API_URL` and
`EXPO_PUBLIC_BASE_URL` from `process.env` (or an `env` option) and fails naming
the variable that is missing, as before. `testDir`, `mockApiCommand` and
`previewCommand` override the template's defaults.

### lefthook

```yaml
# Git hooks. Installed by `pnpm install` (prepare script). The shared hooks
# come from @blinkbitcoin/app-tooling/expo; this file adds this app's own.
extends:
  - node_modules/@blinkbitcoin/app-tooling/presets/lefthook.yml

# Both hooks pass git's own arguments straight through: the script works out
# which two revisions to compare (lefthook's `{1}` templating expanded inside
# `HEAD@{1}`, which made git reject `HEAD@0` on every merge).
post-merge:
  commands:
    install:
      run: bash node_modules/@blinkbitcoin/app-tooling/hooks/install-if-lockfile-changed.sh post-merge {1}
post-checkout:
  commands:
    install:
      run: bash node_modules/@blinkbitcoin/app-tooling/hooks/install-if-lockfile-changed.sh post-checkout {1} {2} {3}
```

lefthook merges an `extends` file **over** the app's own: an app adds hooks and
commands, and may add a key a shared command does not set (`skip: true` turns
one off), but a key the shared file sets wins. `lefthook-local.yml` is still
applied last. The path goes through `node_modules`, so the hooks exist once the
app has installed its dependencies, which is also when `prepare` installs them.

knip's lefthook plugin reads only the app's own `lefthook.yml`, not the file it
extends, so it no longer sees the `commit-msg` hook run `commitlint`: add
`@commitlint/cli` to `ignoreDependencies` in `knip.json`. `pr-title.yml` and
the hook still use it.

### Fingerprint

```js
// Fingerprint (runtimeVersion policy "fingerprint") inputs: the shared source
// skips and ignore paths. Replaces .fingerprintignore as well. Guarded by
// scripts/release/fingerprint.test.mjs.
const { createFingerprintConfig } = require('@blinkbitcoin/app-tooling/expo/fingerprint');

module.exports = createFingerprintConfig();
```

`.fingerprintignore` is deleted: `@expo/fingerprint` appends that file's lines
to the configuration's `ignorePaths`, so the preset's list is the same set and
the file has nothing left to say. `ignorePaths` adds an app's own.
`@expo/fingerprint` swallows a configuration file that fails to load and falls
back to its defaults, so the app's own test that loads `fingerprint.config.js`
for real stays.

### TypeScript

```json
{
  "extends": ["expo/tsconfig.base", "@blinkbitcoin/app-tooling/presets/tsconfig.base.json"],
  "compilerOptions": {
    "paths": { "@/*": ["./src/*"] }
  },
  "include": [
    "**/*.ts",
    "**/*.tsx",
    "modules/**/*.ts",
    ".expo/types/**/*.ts",
    "expo-env.d.ts",
    "src/global.d.ts"
  ],
  "exclude": ["node_modules", "ios", "android", "dist", ".workflows", "rules", ".claude/worktrees"]
}
```

A path in a `tsconfig.json` resolves against the file that declares it. Were
`include`, `exclude` or `paths` in the base, they would point into
`node_modules/@blinkbitcoin/app-tooling/presets/`, so they stay in the app, and so
does `ignoreDeprecations`, whose value depends on the app's TypeScript. The
`extends` array (TypeScript 5.0 and later) is applied in order, then the app's
own options.

`check:types` runs TypeScript 7 (`@typescript/native`, an alias of
`typescript@7.1.2` or later that `sync-tooling` pins), which removed
`baseUrl` and resolves each `paths` target from the file's own directory, so
every target starts with `./`. TypeScript 6 reads that form too, so the move is
safe before the switch; the app keeps `typescript` itself at the version its
Expo SDK picks, for the tools that import TypeScript's JavaScript API. Both
packages install a `tsc` command, so the script runs TypeScript 7 by path
(`node node_modules/@typescript/native/bin/tsc --noEmit`). `sync-tooling`
and the doctor name a `baseUrl` or a target without `./` in the app's
`tsconfig.json` as a step for a human.

### commitlint

```js
// Conventional Commits with a closed scope list. PR titles are linted with
// the same config in CI because squash merges take the title as the message.
export default {
  extends: ['@blinkbitcoin/app-tooling/presets/commitlint'],
  rules: {
    'scope-enum': [
      2,
      'always',
      [
        'app',
        'ui',
        'i18n',
        'graphql',
        'native',
        'plugins',
        'config',
        'tooling',
        'ci',
        'release',
        'deps',
        'deps-dev',
        'docs',
        'e2e',
        'web',
      ],
    ],
  },
};
```

commitlint resolves a base's own `extends` from the base's directory, which is
why `@commitlint/config-conventional` is a peer dependency: pnpm links the
app's copy into this package.

### What the template's own checks need

A few of the template's tests read these files and follow the switch in the
same pull request: `scripts/worktree-ignores.test.mjs` (the worktree entries
now come from the presets), `scripts/release/fingerprint.test.mjs` (the ignore
list moves from `.fingerprintignore` to the configuration), `scripts/init.test.mjs`
(a web-less app passes `{ web: false }` to `withSharedMetroConfig` rather than
losing the resolver lines), and `knip.json`, which names `jest.config.ts`.

The contract check reads these files as text, before anything is installed.
`@blinkbitcoin/app-tooling`'s `check-ignored-directories` goes further for a
consumer's own `make check`: it asks Jest, Metro and oxlint themselves, through
the consumer's configuration and node_modules, whether they skip `.workflows/`
and `.claude/worktrees/` (Claude Code's checkouts of the repository), and holds
Biome, tsc, knip, typos, git, Semgrep and CodeQL to the same pair. Blocking
all of `.claude/` in Metro passes too, since nothing there is app code, and
the root-relative path Expo's crawler asks about is checked in an Expo app
only (`--native-stack expo|bare` overrides the detected stack). See
[its README](../packages/app-tooling/README.md#repository-guards).

## Where a run spends its time

`trace-run`, a program of `@blinkbitcoin/app-tooling`, shows where any GitHub
Actions run spent its time, so a slow pipeline is measured rather than guessed
at. It reads the run through the REST API with the reader's own `gh` login:
it needs `gh auth login` and read access to the repository, and nothing in the
workflows - no permission, no step, no artifact.

```sh
pnpm exec trace-run https://github.com/<owner>/<app>/actions/runs/<run-id>
pnpm exec trace-run <owner>/<app> <run-id> --logs --compare <an earlier run-id>
```

- **What it prints:** the run's wall clock (first job created to last job
  finished); each job's queue time (created to started; a macOS job waiting
  for a runner shows here) and run time, with its result and runner; the
  slowest steps across the run (`--top N`, default 15); and the critical path.
- **The critical path** is read from the timestamps alone: the job that
  finished last, then the job that finished last before it started, and so on
  back. The workflow file and its `needs:` are not read, so two jobs that only
  happened to run one after the other can show as a chain.
- **`--logs`** also reads each finished job's log. The scripts of these
  workflows close a log group with a `trace: <phase> <seconds>s` line, and
  each one is listed under the step that printed it, so a long step breaks
  down into its phases (the emulator boot, the build, the flows).
- **`--compare RUN`** lines up another run (a URL, a run id in the same
  repository, or `owner/repository run-id`): the wall clock, each job by name
  and each step by job and name, with the change, the largest increase first.
- **`--json FILE`** writes the whole tree (run, jobs, steps, phases, critical
  path, slowest steps, comparison) for a script to read; `--attempt N` reads
  an earlier attempt; `--sort run` orders the jobs by run time.
- **Exit codes:** 2 on a usage error, 1 when `gh` is missing (the message
  says to install it and run `gh auth login`) or fails (its own message is
  printed). A run still going is measured up to now.

In shared-workflows itself, `make report-run-timing RUN=<run URL>` runs it
(`ARGS='--logs'` for more).

## Dependency age

`check-dependency-age`, a program of `@blinkbitcoin/app-tooling`, fails when a
pinned version is older than its limit while a newer release exists.
Dependabot only proposes a bump and cannot enforce a maximum age; this check
can. It reads the publish dates from the npm registry, and a Nix flake's from
GitHub, so it needs the network, and its verdict moves with each release
upstream rather than with a change: it is not in `make check` and gates no pull
request. Every app runs it weekly through
[`check-dependency-age.yml`](#check-dependency-ageyml), from the
`ci-dependency-age.yml` caller `sync-tooling` gives it, and on a laptop with
`make check-dependency-age`.

```sh
pnpm exec check-dependency-age                       # ./package.json, and ./flake.lock when there is one
pnpm exec check-dependency-age --runtime-days 14     # a tighter limit for what ships
```

- **The limits:** a runtime dependency (`dependencies`, what ships in the app)
  may lag a newer release by 30 days (`--runtime-days`), a development
  dependency (`devDependencies`) by 90 (`--dev-days`). A pin past its limit is
  fine while it is still the newest release, and a newer major counts: a
  breaking change is no reason to stay behind. A newer patch counts once it is
  a day old, and a newer minor or major once it is 7 days old, the cooldowns
  Dependabot keeps (`--patch-cooldown-days`, `--dev-cooldown-days`,
  `--runtime-cooldown-days`).
- **A Nix flake:** an app with a `flake.lock` has each GitHub input of its
  flake checked as a development dependency (`--flake-lock FILE` names another
  file). An input that follows a branch (`nixos-unstable`, or the default
  branch) is as old as its lock, and stale past 90 days once the branch has a
  newer commit at least 7 days old: `nix flake update` is due. An input on a
  release branch (`nixos-25.05`) is a line, as old as the day it branched, and
  stale once a higher branch of the same name (`nixos-26.05`) has been out 7
  days and the line is past 90; while it is the newest line, its lock is held
  to the branch rule too. An exception's `version` names the input's ref
  (`"version": "nixos-25.05"`). Inputs of inputs move with them and are not
  checked; an input of another type (`path`, `git`) is skipped with a note.
- **Held pins:** a pin the app holds back on purpose is an exception in the
  `dependencyAge` section of its `app-tooling.json`, with its reason; it is
  printed as held and does not fail the run. A `*` in the name matches any run
  of characters, which is how an Expo app holds what its SDK fixes until the
  next SDK supports the newer release:

  ```json
  {
    "dependencyAge": {
      "exceptions": [
        { "name": "react-native", "reason": "the Expo SDK fixes it; it moves with the SDK" },
        { "name": "expo-*", "reason": "the Expo SDK fixes it; it moves with the SDK" },
        { "name": "jest", "version": "30.5.2", "reason": "30.6 breaks the preset", "until": "2027-01-31" }
      ]
    }
  }
  ```

  A `version` holds the pin only while it is that version; an `until` day is
  the last day it holds, after which the pin counts again and the exception is
  named. An exception that matches no pin, or holds nothing stale, is noted so
  it can go.
- **Prereleases, aliases, ranges:** an `npm:` alias is read as the package it
  names; a prerelease pin is stale when a higher stable release, or a higher
  prerelease on its channel or a later stage, is past the limit; a range has no
  age and is skipped with a note. A stable pin never goes stale for a
  prerelease: a package that only ships betas holds nobody back.
- **A prerelease that ships:** a runtime dependency whose version names a
  prerelease, exact or as a range bound (`"wallet-sdk": "2.0.0-beta.3"`,
  `"^2.0.0-beta5"`, or an upper bound such as `"<2.0.0-rc.1"`, which takes
  2.0.0's earlier prereleases; only `<2.0.0-0` takes none, in `dependencies`
  or `optionalDependencies`), fails the run
  until an exception names it with the reason it ships, stale or not; a
  development dependency may be a prerelease freely. The contract's
  `runtime-prereleases.package-json` row applies the same rule offline, so the
  Contract job fails on the pull request that adds one, not a week later. Give
  the exception the prerelease's `version` (or the whole range, `^2.0.0-beta5`),
  so the next beta is a decision again:

  ```json
  { "name": "wallet-sdk", "version": "2.0.0-beta.3", "reason": "the 2.0 API the wallet needs ships only as a beta", "until": "2027-03-01" }
  ```
- **Exit codes:** 1 when a pin is stale or a runtime prerelease is unnamed, 2 on a usage, registry or network
  error, 0 otherwise.

The packages `sync-tooling` writes into an app are held to the development
limit in shared-workflows itself (`self-dependency-age.yml`, weekly), along
with the tools `versions.json` pins. See
[its README](../packages/app-tooling/README.md#check-dependency-age) for every
flag.

## The store-release plugin

Getting an app from the unsigned builds these workflows produce to a submittable
App Store Connect and Google Play listing is forty-odd console steps and a dozen
credentials. `plugins/store-release` is a Claude Code plugin that walks it: four
skills (`store-setup`, `store-consoles`, `store-credentials`, `store-metadata`) that
keep one resumable checklist in the app's `.store-setup/state.json`, give the exact
console click-paths (driven in the browser or handed to a person), validate each
credential locally before it is pushed to GitHub through stdin, and fill and sync the
store listing. Nothing in it is copied into the app.

Opt in from the app's committed `.claude/settings.json`:

```json
{
  "extraKnownMarketplaces": {
    "shared-workflows": {
      "source": { "source": "github", "repo": "blinkbitcoin/shared-workflows", "ref": "v0" }
    }
  },
  "enabledPlugins": { "store-release@shared-workflows": true }
}
```

The plugin follows `v0`, the latest release, unlike the workflows, which an
app pins to a release's commit: it is a tool someone runs at a desk, not code CI
runs, so a fix to a skill reaches you without a pin bump. `ref` takes a tag, a
branch or (with `sha`) a commit, to hold it at one release instead. The skills run against the app
you are in and expect what these workflows already expect of it: a `fastlane/`
directory (set `FASTLANE_DIRECTORY`, relative to the repository root, when it sits
elsewhere, as `fastlane-directory` does for the workflows), the five Fastfile contract
variables, and `gh` logged in to the repository. The identifiers gate compares the
`IOS_BUNDLE_ID` and `ANDROID_PACKAGE` variables with the app's own configuration:
`app.config.*` or `app.json` on Expo, the Xcode project and `android/app/build.gradle`
on a bare app.

The skills' own suites run in this repository (`test/store-release-plugin.bats`). Two
comparisons need more than the plugin has: the variable and secret names
`push-to-github.sh` lists against an app's runbook and workflows, and the lists in the
metadata scripts against the app's lanes and the fastlane gem. They run when
`APP_REPO_ROOT=<an app checkout>` is set (or, for the metadata ones, when this
repository's own lanes and the gems `make test-fastlane` installs are found), and
the suites report them as skipped, by name, otherwise.

## Gotchas encoded

Hard-won CI/E2E lessons (mostly from `blinkbitcoin/esign`), and exactly where
each one lives so a future edit doesn't quietly regress it.

| Lesson | Encoded in |
| --- | --- |
| A network blip must not turn a release red, and only a step that is safe to repeat is run again | `scripts/lib/common.sh` `retry_command ATTEMPTS DELAY_SECONDS -- COMMAND` (logs each failed attempt, returns the last status), used by `scripts/native/pods.sh` (`pod install`, 3 attempts, 20 s apart), `scripts/release/release-assets.sh` (`gh release upload --clobber`, 3 attempts, 15 s apart, a repeat overwriting what a dropped one left) and `scripts/ota/smoke.sh` (the manifest GET, 3 attempts, 5 s apart, only on no answer or a 5xx). Never around `scripts/ota/publish.sh`: each publish creates a new update |
| A hung Maestro driver must never eat the job twice | `scripts/e2e/maestro-bound.sh` (`bounded_maestro`, exit `124`) + `scripts/e2e/maestro-suite.sh` (`run_maestro_suite`, which `ios-maestro.sh`/`android-maestro.sh` call: retry only on a real failure, never on `124`) |
| The suite's own timeout must not race the step's `timeout-minutes` | `scripts/e2e/step-timeout.sh` (step timeout = `suite-timeout-minutes + 5`), consumed via `fromJSON(steps.timeout.outputs.minutes)` in `test-e2e.yml` |
| A hung pod install or lane must fail on its step, not burn the release build's whole 90 macOS minutes with no step named | `build-ios.yml` bounds `Pod install` (10), `Fastlane ios build` (40) and `Fastlane ios verify` (10), and `build-android.yml` its two lanes (40, 10): about twice the slowest run measured on the template, adding up to less than the job's bound so each can fire; `test/workflow-shape.bats` pins the values and holds every step bound below its job's |
| Killing Metro must kill its whole process group, not just the wrapper pid | `scripts/e2e/README.md` notes `kill -TERM -"$(cat "$WORKFLOWS_OUT/metro.pid")"` (leading `-`), which `metro-start.sh` also logs when it starts Metro; nothing kills Metro itself — the job teardown reaps the process group |
| The first app launch must not race a cold Metro bundle | `scripts/e2e/metro-wait.sh` pre-warms the bundle the app will ask for (the manifest's `launchAsset`; `index.bundle` on a bare app) before `app-launch.sh` runs |
| The native dependency hash must be computable before `pnpm install`, or a cache lookup blocks on an install | `scripts/ci/native-hash.sh` reads `pnpm-lock.yaml` directly via `yq` instead of `pnpm list` |
| `android-emulator-runner`'s `script:` can only run once per invocation and must be a single line | `test/workflow-shape.bats` ("every android-emulator-runner script: is a single 'bash ...' line"); `android-maestro.sh` does prepare→record→launch→suite→forensics itself for exactly this reason |
| The AVD snapshot must have dialogs suppressed or the suite hangs on a first-boot dialog | `scripts/e2e/android-emulator.sh snapshot-bake` (`hide_error_dialogs 1`, `anr_show_background 0`), cache key suffix `-hidedialogs` documents the content, not a read value |
| Two runners on one self-hosted Linux machine must not share an emulator port or a virtual device, and a device kept warm there must still be rebuilt by a `native-cache-version` bump | `scripts/e2e/emulator-port.sh` publishes the runner's `WORKFLOWS_EMULATOR_PORT` (5554 when unset) and a device name made from it and the AVD cache key (`test-<port>-<first 8 hex digits of the key's SHA-256>`, so apps with different keys sharing a runner keep a device each) to both `android-emulator-runner` steps; the system image and AVD caches skip a self-hosted runner, and `scripts/e2e/avd-warm.sh` bakes the snapshot there only when the device on disk lacks it or was made for another AVD cache key, and keeps the port's two most recently used devices. The machine's one adb server (a service of the runner setup's, on port 5037, the one Maestro talks to) sees every emulator, so the runner's `.env` also sets `ANDROID_SERIAL=emulator-<port>`, which adb reads and `scripts/e2e/android-maestro.sh` passes to Maestro as `--device` (no `--device` when it is unset, as on a GitHub-hosted runner) |
| A crash-report scan must not pick up a stale crash from a previous job on the same runner | `scripts/e2e/collect-forensics.sh` filters iOS `DiagnosticReports` to files newer than `$WORKFLOWS_RUN_START`, stamped once by `scripts/lib/e2e-env.sh` (`workflows_e2e_init`); `test/e2e-app.bats` |
| `docs-only` classification must use merge-base semantics, not raw two-dot diff, so a target-branch advance doesn't retroactively flip a PR to non-docs-only | `scripts/ci/changed-class.sh` (falls back to two-dot only when `git merge-base` itself fails, with a warning) |
| One docs rule, not two: a caller's `paths-ignore` is a second, narrower list that drifts from the classifier's (it misses `LICENSE` and the issue/PR templates) | `check.yml` derives `BASE_SHA` from `github.event.before` on a push, so `scripts/ci/changed-class.sh` classifies pushes too and the caller's `ci.yml` carries no `paths-ignore` |
| An unclassifiable range must fail open, not abort the step under `set -euo pipefail` | `scripts/lib/changed-files.sh` guards an empty base, the all-zero base of a branch's first push and an unreachable base (`git cat-file -e`); `scripts/ci/changed-class.sh` then emits `docs-only=false` and every `*-changed=true`, and exits 0 |
| A suite class must never skip a path nobody thought about | `scripts/ci/changed-class.sh`'s classes are ignore-based: a suite runs unless every changed path is on its irrelevant list, so a new directory runs everything |
| `sudo`-based Linux-runner scripts (free disk, KVM, Playwright's system packages) must change nothing anywhere but a GitHub-hosted Linux runner (macOS, a laptop, a self-hosted machine) | `scripts/ci/free-disk.sh` / `scripts/ci/enable-kvm.sh` guard on `GITHUB_ACTIONS=true && RUNNER_OS=Linux` and skip on `RUNNER_ENVIRONMENT=self-hosted` (where `enable-kvm.sh` only checks `/dev/kvm`), overridable with `WORKFLOWS_FORCE_RUNNER_SCRIPTS=1`; `scripts/web/playwright-install.sh` drops `--with-deps` there |
| Forensics collection must never fail the job it's diagnosing | `scripts/e2e/collect-forensics.sh` (`set -uo pipefail`, no `-e`; explicit `exit 0`) |
| E2E must never run against a production app id/scheme | `scripts/e2e/README.md`: "`APP_VARIANT` must not be `production` for E2E" |
| A reusable workflow must check out *itself* at the calling job's ref, not the caller's, or `$WORKFLOWS_DIR` scripts silently drift from the pinned version | Every job: `repository: ${{ job.workflow_repository }}`, `ref: ${{ job.workflow_sha }}` into `.workflows/`; enforced by `test/workflow-shape.bats` |
| A Playwright run against a web export should test the artifact that will actually deploy, not a fresh, possibly-different export | `build-web.yml`'s `e2e` job downloads the `build` job's `web-dist` artifact and sets `PLAYWRIGHT_SKIP_EXPORT=1` (see [above](#the-web-build--e2e-contract) for the consumer-side half of this contract) |
| Cancelling stale runs must not cancel the run doing the cancelling | `scripts/ci/cancel-runs.sh` excludes `$GITHUB_RUN_ID` from its own query |
| A build number must never go backwards (stores reject the build forever), so a merge of a long-lived branch must not jump it either | `scripts/release/resolve-version.sh` counts `git rev-list --count --first-parent HEAD`, plus a monotonic `BUILD_NUMBER_OFFSET`; pinned by `test/resolve-version.bats` |
| An OTA update whose native fingerprint differs from the installed binary crashes every user on the channel on launch | `scripts/ota/fingerprint-gate.sh` compares per platform and dies on any mismatch (and on a `build-info.json` with no `fingerprint` block); `test/fingerprint-gate.bats` |
| A promotion must not ship a binary whose own build never went green | `scripts/release/require-green-run.sh` (polls `gh run list`; failure, cancellation, skip and "no run at all" are each fatal); `test/require-green-run.bats` |
| A decoded signing secret must never be world-readable, and a truncated one must not silently become an empty key file | `scripts/release/decode-secrets.sh` creates each file `600` inside a `700` directory *before* writing, and dies on a zero-byte decode; `test/decode-secrets.bats` |
| A release created with `GITHUB_TOKEN` does not trigger the `release: published` workflows that depend on it | `publish-github-release.yml` mints an `actions/create-github-app-token@v3` token when `RELEASE_TAGGER_APP_ID`/`RELEASE_TAGGER_APP_PRIVATE_KEY` are set |
| An Android crash report is unreadable forever without that build's mapping file | `build-android.yml` uploads `android-mapping` (and the apk) with `if: !cancelled()`, so a failed `verify` still yields them |
| An OTA gate wired to a same-run artifact silently stops guarding, because `download-artifact` only sees the current run | `scripts/ota/baseline.sh` fetches the baseline `build-info.json` from the `baseline-tag` release's **assets** via `gh release download`; a missing tag or asset is fatal |
| A lane fails in `before_all` when any of the five contract variables is empty — including the other platform's ids | All five are required inputs on the three lane-running workflows; `test/workflow-shape.bats` asserts every `fastlane.sh` step receives them |
| fastlane runs a lane with cwd = `fastlane/`, so a relative path handed to a lane resolves one directory too deep | `scripts/release/fastlane.sh` absolutises every path variable before `bundle exec` |
| A secret decoded to a file is not the same as a secret in the lane's environment — the template's lanes read `ENV.fetch('ASC_KEY_P8_BASE64')` | Both forms are passed; `test/workflow-shape.bats` asserts every declared secret reaches a `fastlane.sh` step's `env:` |
| Re-running a failed release job must not duplicate the section it appended to the release body | `scripts/release/release-assets.sh` `append` strips any section with the same heading first; `test/release-assets.bats` asserts two runs give a byte-identical body |
| A bare `[[ ]]` assertion in a bats body cannot fail the test under macOS's bash 3.2, so a security control can silently stop checking | `test/test_helper.bash` (`fail`/`contains`/`not_contains`) and the `\|\| fail` form in every release test file |
| A promoted release must ship the bytes that were tested, not a rebuild (a rebuild has a different signature and fingerprint) | `publish-github-release.yml`'s `promote` + `from-tag` downloads the pre-release's assets and re-uploads them; `delete-source` runs only after the upload |
| A build signed with the public debug key must not reach users from a release | `build-android.yml` records how it signed; `scripts/release/release-assets.sh` leaves a development build off a `promote` or `latest` release and says so on it |
| `github.sha` on a `release: published` event is the default-branch tip, not the tag's commit | `scripts/release/target-sha.sh` resolves `TAG^{commit}` and feeds it to the green-run gate and `build-info.json`; exposed as `build-prepare`'s `sha` output |
| A renamed App Review env name breaks the review form silently - deliver and pilot accept a smaller hash without erroring | `test/workflow-shape.bats` derives the names from the package's `fastlane/lanes/shared.rb` and compares both directions |
| A non-secret value passed as a workflow input is public, so a credential smuggled through one leaks quietly | `scripts/lib/build-env.sh` refuses keys ending in `_KEY`/`_TOKEN`/`_PASSWORD`/`_SECRET`/… and logs key names only; `test/build-env.bats` (the key rules) and `test/lib-build-env.bats` (the library) |
| An unset repo variable is `''`, which a `type: number` input rejects outright | The guide's `fromJSON(vars.X \|\| '1000')` idiom for `build-number-offset` and `rollout` |
| No runner image ships bundletool, and the `android build` lane needs it to derive the universal APK | `build-android.yml` installs the pinned jar via `scripts/ci/bundletool-install.sh` before the lane runs, and before prebuild, so a wrong version or checksum fails early (version kept equal to `scripts/lib/versions.sh` by `check-version-pins.sh`; the order held by `test/workflow-shape.bats`) |
| A wrong or missing `build-info-artifact` failed the build only after Setup, prebuild and, on iOS, pod install, minutes of macOS time | `build-ios.yml` and `build-android.yml` download it right after "Publish the release output directories", before Setup; `test/workflow-shape.bats` holds that order |
| A Release E2E build resolves `.env.production` at bundle time, so `EXPO_PUBLIC_*` from a dotenv file never reaches it; an exported variable beats the dotenv file, `NODE_ENV` does not (`@expo/env` assigns it from `--dev`) | `test-e2e.yml`'s `environment-variables` input, published before `Prebuild (ios)` and `Prebuild (android)`; the template passes its mock API URL there |
| A `.app` built against one `environment-variables` must not be restored for another, or the fix looks like it did nothing | `scripts/ci/native-keys.sh` folds a digest of `BUILD_ENV` into `ios-key` (`-env{8hex}`; empty leaves the key byte-identical); `test/native-keys.bats` |
| `environment-variables` reached only the iOS build: the Android E2E build never got it, and a `Debug` app loads its JavaScript from Metro, which inlines `EXPO_PUBLIC_*` as it serves the bundle, so a value published only at build time never reached the JavaScript of a `Debug` app | `test-e2e.yml` publishes it in `build-android` before `Prebuild (android)` on a miss, with the same `-env{8hex}` in `android-key`, and in the `android` job, and the `ios` job for `Debug`, before `Start Metro`; `test/workflow-shape.bats`, `test/native-keys.bats` |
| A Release iOS app never asks Metro for a bundle, so starting Metro for it is pure wall clock — and a launch script must not demand `metro.log` on that path | `test-e2e.yml` `ios` job gates `Start Metro`/`Wait for Metro` on `ios-configuration != 'Release'`; `scripts/e2e/app-launch.sh` requires `metro.log` only when it will read it, and a local Metro started outside `metro-start.sh` counts when it answers on its port; `test/app-launch.bats` |
| On an iOS cache hit the job must not install a dependency tree to produce a warning: the warm build was 1m57s against 13s for the same job in esign | `scripts/lib/e2e-app.sh` `workflows_ios_scheme` returns the workspace filename and cross-checks the Expo config only when it is already at hand; `test-e2e.yml` `build-ios` skips `Setup` and `Publish environment-variables` on a hit (and `build-android` its own `Publish environment-variables`); `test/e2e-env.bats` |
| Skipping `Setup` skips the only step that published `$WORKFLOWS_DIR`, and every later `run:` is `bash "$WORKFLOWS_DIR/…"` — exit 127 on the first warm run | `test-e2e.yml` `build-ios` runs `scripts/ci/workflows-env.sh` as its own unconditional first step |
| Ten steps that ran `env-publish.sh` were named "Publish WORKFLOWS_DIR environment" but published only the output directories, so a missing `$WORKFLOWS_DIR` sent the reader to a step that never set it | The steps are named "Publish the release output directories" and "Publish the E2E output directory and run start"; both `env-publish.sh` scripts log that `WORKFLOWS_DIR` is not published yet and name Setup's "Export WORKFLOWS_DIR environment" step, and fail when it is set to something that is not a directory; `test/workflow-shape.bats` allows a step named for `WORKFLOWS_DIR` only when it runs `workflows-env.sh`; `test/release-env-publish.bats`, `test/e2e-env-publish.bats` |
| The first `simctl openurl` of a simulator session puts up "Open in <app>?", and on a loaded runner the app acted on that first link ~40 s late — during the *next* flow; iOS remembers the choice, so every later open is alert-free and immediate | Consumer side: the template's `00-launch.yaml` opens a Home no-op link first (ADR 0010 there). Here: `ios-simulator.sh record start` streams the unified log so the alert and the `UIOpenURLAction` hand-off are in `forensics-ios` as `ios-unified.log` |
| A suite that only passes on the retry is a failure signal GitHub paints green: the artifact carries the retry's files | `ios-maestro.sh`/`android-maestro.sh` log `rerunning the suite once`; read the job log for it before trusting a green run (see `docs/forensics.md`) |
| The Maestro driver-startup timeout must be strictly below the suite bound, or a runner that fails to launch (`TEST EXECUTE FAILED`) burns the whole bound as exit 124 - which is never retried - and zero flows run | `scripts/lib/e2e-maestro.sh` `workflows_driver_startup_timeout` (validates, exports; 300000 default on both platforms), called by both maestro scripts; `test-e2e.yml` passes 300000; `test/e2e-maestro.bats` |
