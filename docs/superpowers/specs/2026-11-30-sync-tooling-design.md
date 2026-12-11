# sync-tooling: one command to set an app up, and the same command to keep it current

Status: steps 1 to 3 and the platform versions are built (each "as built"
section below says how it turned out); steps 4 and 5 are to come.

## The problem

An app joins the family by copying files from the template and the consumer
guide, then keeps them current by hand. The pieces that make that painless
already exist, separately: `contract.json` says what an app must have, the
consumer fixtures (`test/fixtures/consumer-min`, `consumer-bare`) are the
smallest set of files that satisfies it, the Expo presets hold the generic
configuration, `setup/toolchain.sh` installs whatever the app's `package.json`
lists, and `fix-tooling-pin` moves the app to a new shared-workflows commit.
What is missing is the step between them: nothing writes the app's
`package.json`, scripts and starter files, and nothing moves the npm packages
the presets depend on, so every app pins its own and drifts.

blink-mobile is the first real case: its branch `ci/remove-legacy-ci` removed
the old lint, format, E2E (Detox, WebdriverIO), fastlane and CI setup, and it is
a **bare** React Native app (committed `ios/` and `android/`, no Expo), which
most of today's Expo presets do not fit.

## The command

```
sync-tooling [--root DIR] [--native-stack expo|bare] [--ref REF] [--check] [--no-install]
```

- With no flags it brings the app to the shared setup and runs `pnpm install`
  (`--no-install` stops before it). Run again, it updates. There is no separate
  update command.
- `--check` changes nothing and exits 1 naming every difference; the `checks`
  profile runs it, so drift is red in CI rather than found later.
- The stack comes from `lib/native-stack.mjs`, the rule every other part of the
  package already applies; `--native-stack` overrides it.
- `fix-tooling-pin` runs it after moving the pin, so the Dependabot PR that bumps
  shared-workflows brings the new tool versions and scripts in the same commit.

## What it manages, by who owns it afterwards

### 1. Owned by the package: set on every run

- **Tool versions.** `packages/app-tooling/sync/dev-dependencies/package.json` lists the
  npm packages the shared checks need, each pinned exactly, as its
  `devDependencies`. Dependabot watches it (an `npm` entry in `dependabot.yml`,
  the same 30-day cooldown), so a bump is a reviewed PR here, run against the
  preset tests, before any app sees it. `sync-tooling` writes these exact versions
  into the app's `devDependencies`.

  | Area | Both stacks | Expo only |
  | --- | --- | --- |
  | Lint, format | `oxlint`, `@biomejs/biome` | `eslint-plugin-expo` |
  | Commits | `@commitlint/cli`, `@commitlint/config-conventional` | |
  | Unused code | `knip` | |
  | Unit tests | `jest`, `@testing-library/react-native` | |
  | Web E2E | | `@playwright/test` (web profile only) |
  | Release | | `@expo/fingerprint`, `expo-doctor` |

  Packages tied to the app's Expo SDK (`jest-expo`, `typescript`, `@types/react`)
  are not pinned here: `sync-tooling` adds them with `expo install`, which picks the
  version that SDK expects. A bare app keeps its own `typescript` and Jest preset
  (`react-native`'s), since nothing here pins React Native.

  Mise tools (lefthook, typos, gitleaks, semgrep, Maestro and the rest) already
  come from `versions.json` through the app's `.mise.toml`; `sync-tooling` keeps the
  tool lines it owns there between `# app-tooling:start` and `# app-tooling:end`
  markers, and leaves node, pnpm, ruby and java to the app.

- **Package scripts.** The 19 the contract requires (`check:lint`,
  `test:coverage`, `check:licenses`, ...) get the shared command when missing.
  A script that differs from the shared command is left alone and reported (an
  app may have a reason); `--check` reports it too.

### 2. Created once when missing, then the app's

Never overwritten: `sync-tooling` lists what it skipped because it already exists.

| Area | Files | Source |
| --- | --- | --- |
| Lint, format, spell, unused | `oxlint.config.mts`, `biome.json`, `typos.toml`, `knip.json` | the `fixtures/template/*/future.*` files the preset tests already hold to the consumer guide |
| Hooks, commits, types | `lefthook.yml`, `commitlint.config.mjs`, `tsconfig.json` | the same |
| Unit tests (Expo) | `jest.config.ts` | the same |
| Ignores | missing lines appended to `.gitignore` (`.workflows/`, `.claude/worktrees/`) | the ignore list in the consumer guide |
| CI | the thin callers under `.github/workflows/` (`ci.yml`, `ci-security.yml`, ...), pinned to the same commit as the app-tooling dependency | `consumer-min` (Expo) or `consumer-bare` (bare) |
| Security | `security-settings.json` with the shared defaults | the template's |
| Release | `Gemfile`, `fastlane/Fastfile` (the one import of the shared lanes), `fastlane/Pluginfile` | the template's, `consumer-bare`'s |
| E2E | `.maestro/config.yaml` and one launch flow using the app's identifier | new, from the app's identifiers |

The starter files move into the package (`packages/app-tooling/sync/files/`), and the
existing tests point at them, so each one is held to the guide in one place.

### 3. Reported, not created

What needs a person or a secret: signing (`fastlane/Matchfile`, keys), store
metadata and screenshots, the repository's secrets and variables, Maestro flows
beyond the launch flow. `sync-tooling` ends with this list and points at the
store-release plugin's skills for the store part.

## Decisions

All three as recommended (2026-11-30). A replacement for Jest may come later,
after this work.


1. **The Makefile.** The contract requires `make ci` to reach every CI gate. The
   template's Makefile is about 15 KB, most of it generic. Recommended: ship that
   generic part as `sync/app.mk` in the package, which an app's Makefile includes
   (one line, created when missing), so the gates are shared like everything
   else. The alternative is a starter Makefile copied once, which then drifts.
2. **Bare apps and the Expo presets.** Proposed: a bare app gets the oxlint preset
   without the Expo plugin (`createOxlintConfig({ stack: 'bare' })`), Biome,
   lefthook, commitlint and the TypeScript base, and keeps its own Jest and Metro
   configuration. A bare Jest preset is a later step.
3. **Where to build it.** On a branch stacked on `feat/app-tooling-oxlint`, local
   only, as everything so far.

## Order of work

Each step lands with its tests (every program has its own test at 100%, and the
starter files stay held to the guide), and is tried on a copy of blink-mobile's
branch and of the template before the next.

1. The versions table, its Dependabot entry, `sync-tooling` for dependencies and
   scripts, `--check`, and the call from `fix-tooling-pin`.
2. The starter files for lint, format, hooks, commits, types, spell and unused,
   and the `.gitignore` and `.mise.toml` blocks.
3. The CI callers, `security-settings.json`, and the Makefile include (question 1).
4. Fastlane and Maestro, and the closing report.
5. The docs: consumer guide, adoption guide, package README, an ADR.

## Step 1, as built

- `packages/app-tooling/sync/dev-dependencies/package.json` is the table: exact
  versions, each with the stack and profile that take it (`appTooling.when`),
  the SDK-tied packages `expo install` adds (`appTooling.expoInstall`), and
  the recorded exceptions to the 30-day cooldown (`appTooling.exceptions`:
  oxlint 1.95.0, because 1.90.0 reports 33 false positives on Reanimated code in
  blink-mobile). Every other pin is the newest release inside the cooldown.
- `lib/sync-dependencies.mjs` reads it and holds the shared command of each script the
  contract requires; `bin/sync-tooling.mjs` applies both; the contract row
  `dev-dependency-pins.package-json` holds an app to the versions;
  `fix-tooling-pin` runs `sync-tooling` from the package it just installed.
- Renamed from init-app: most runs are updates, not a first run.
- The doctor reports the same findings after the machine checks
  (`syncFindings`, the function `--check` prints), each a FAIL fixed by
  `pnpm exec sync-tooling`, and names `check-contract` for the rest. Later
  steps' files and conventions join the same findings, so the doctor explains
  them too.
- Whether to install is decided by `node_modules`, not by whether
  `package.json` changed, so a run after a failed install installs.
- Tried on a copy of blink-mobile's branch (bare): five packages set
  (commitlint moved down from 21.3.0, released two days earlier, to 21.2.4),
  nine of the app's scripts noted as its own and kept, the contract row red
  before and green after. Two problems there were the machine's, not
  `sync-tooling`'s: pnpm's switch to the `packageManager` version (12.23.0, mise
  has 12.3.4) fails, and the app's `postinstall` runs `pod install` under a
  Ruby that is not installed.

## Step 2, as built

- `sync/files/` holds the starters, in `common/`, `expo/` and `bare/`. The
  template's `future.*` files could not be them: they carry the template's own
  scopes, restricted imports and paths. Each starter is a few lines over its
  preset; `sync-files.test.mjs` evaluates the oxlint and Jest ones against the
  preset, holds the rest to it, and checks an app made of them meets every
  ignore row of the contract on both stacks. The guide shows each as it is.
- `createOxlintConfig({ stack: 'bare' })` is the bare app's: no
  eslint-plugin-expo and none of Expo's three rules.
- lefthook joins the version table, held equal to `versions.json`; `prepare`
  (`lefthook install`) is added when the app has none, and an app's own
  `prepare` that does not install the hooks is a note.
- `.gitignore` gains `/.workflows/` and `/.claude/worktrees/` when missing; a
  parent's line counts. `.mise.toml` keeps typos and gitleaks, the tools the
  shared hooks run through mise, between markers; the app's own line for one of
  them moves into the block.
- `sync/dev-dependencies/package.json` was missing from the published `files` in
  step 1, so the published package would have crashed in every app.
  `package.test.mjs` now fails on any file a program reads from the package
  directory that npm would not pack.
- yq waits for the E2E step: nothing shipped runs it directly yet.

## Step 3, as built

- `sync/app.mk` holds every shared target, taken from the template's Makefile:
  setup, the sync and pin targets, each gate as `pnpm <its script>` (so an app's
  own script is what `make` runs too), `check-ci` as its commands, since
  `check:ci` runs it, the security scanners, tests, the verifiers and `help`.
  `SHELLCHECK_PATHS`, set before the include, widens `check-ci`'s shellcheck.
- The aggregates are not in it. `check`, `check-code` and `ci` differ by stack
  and by the callers' toggles, and the contract's `make-ci-reaches-ci` and
  `ci-runs-make-ci` rows hold `make ci` to exactly what CI runs, so a fixed set
  would fail one app or the other. `sync-tooling` writes them into the app's
  Makefile between `# app-tooling:start` and `# app-tooling:end`, from the
  gates `check()` finds on, and gives a gate a caller renamed a target of its
  own. `check-code` is always there, because `sync/app.mk`'s `test` needs it.
- A new Makefile is the include and the block. A Makefile without the include
  is the app's: a note says how to adopt it, and nothing is written.
- Adopting it turned up a loop: the template's `check:docs`, `check:secrets` and
  `check:release` scripts were `make check-...`, whose shared recipes run
  `pnpm check:...` back. `sync-tooling` sets such a script to the shared command
  and says so; a looping script with no shared command (`test` as
  `make test-unit`) fails the run with what to do.
- `check-make-target-names` and `check-docs`' command table spare the targets
  of an included `sync/app.mk`. Without that, `check-expo-health` failed every
  Expo app's name rule, and each target added there would have failed every
  app's `AGENTS.md` table on the next pin bump: a change here that consumers
  have to follow.
- The callers are the guide's examples (`sync-files.test.mjs` holds them to the
  fixtures), created where the app has no file of that name and calls none of
  their workflows from a file of its own, at the ref its callers already pin.
  The Expo `ci.yml` drops the fixture's mock API hooks, which name scripts only
  the template has. They count before they exist, so the run that creates
  `ci-security.yml` also creates `security-settings.json`, the package's
  defaults file as it is.
- Tried on a copy of blink-mobile's branch: `ci-pr-closed.yml` and
  `ci-security.yml` created at its pin (`b8a28fe`, v0.30.0), with
  `security-settings.json`; its own Makefile noted. Tried on a copy of the
  template adopting the include (50 targets deleted, its own 18 kept): the
  three loops fixed, the block holds the same gates as its hand-written
  aggregates, both contract make rows pass, and the command table is in step.
  The template's own adoption still drops its `check-expo-health` allowance,
  which the name check now names as stale.
- The Dependabot ignores for the shared npm packages are not written: the
  contract row's fix already says to leave them out, and rewriting an app's
  `dependabot.yml` is step 4's closing report's to name, not to do.
- One command for a new repository:
  `pnpm dlx --package="github:blinkbitcoin/shared-workflows#v0&path:/packages/app-tooling" sync-tooling`.
  pnpm runs a program from a folder of a git repository (tried: about two
  seconds); npm cannot. pnpm hashes the install directory, so the copy cannot
  tell which commit it is: without the package, `sync-tooling` looks `--ref`
  (`v0`) up with `git ls-remote`, adds the package at that commit, installs,
  and hands over to the installed copy. Callers it creates in an app with none
  call that commit with the release tag on it, so `pin.one-commit` holds from
  the first run; a commit with no release tag leaves them at `@v0`, with a note.
- An app on npm, yarn or bun is moved to pnpm before anything else
  (`lib/sync-package-manager.mjs`). `packageManager` is written first, because pnpm
  will not run in a directory that names another manager; `pnpm import` then
  converts npm's and yarn's lockfiles with their resolved versions (tried on
  both); the old lockfile goes last, so a failed import is retried by the next
  run. Unambiguous script calls are rewritten; the rest, npm `overrides` and
  yarn's and bun's settings files are notes. Tried on an npm and a yarn
  project, with the real `git ls-remote`: `v0` resolved to `b8a28fe` (v0.30.0),
  the callers written at `b8a28fe... # v0.30.0`.

## Platform versions, as built

The requirement: build with the latest stable Xcode, iOS SDK and Android SDK
(App Store Connect and Google Play refuse less), and support the latest iOS
major only, because the apps use a feature only iOS 27 has. Android keeps each
app's own minSdk.

- One table, `platforms` in versions.json: ios (runner xcode-27, xcode 27.2,
  sdk 27.2, deploymentTarget 27.0) and android (compileSdk and targetSdk 37,
  compileSdkPlatform 37.0, buildTools 37.0.0, emulatorApiLevel 37.0). A shell entry names a
  pin with `platform`, so versions.sh carries them without a second copy.
- CI: `macos-26` had Xcode 26.6 at most; GitHub's `xcode-27` image has 27.0 to
  27.2 (default 27.1) and the iOS 27 runtimes. Every macos-runner default moved
  to it. The Xcode is chosen by `scripts/native/select-xcode.sh`, not by the
  input's default, because callers pass `${{ vars.XCODE_VERSION }}` and an unset
  variable is an empty string, which beats any default; it fails naming the
  runner label when the image lacks the Xcode. The iOS E2E picks a simulator on
  the pinned SDK's runtime only.
- Android API 37 is published as `android-37.0`, and only as `google_apis`
  (no `default` image), so the E2E emulator target and its cache keys changed
  with it, and `android-api-level` became a string.
  Correction (2026-12-01): that premise was wrong; `android-37.0;default` exists for x86_64 (866 MB) and arm64-v8a, and the emulator uses `default`.
- Laptops: setup/ios.sh requires the pinned Xcode and runtime, setup/android.sh
  installs the pinned platform and build-tools besides React Native's, and the
  doctor's Xcode minimum is the pin.
- Release gate: verify-ios reads DTXcode, DTPlatformVersion and
  MinimumOSVersion; verify-android reads the target and compile SDK from the
  APK's badging. Each is a floor.
- Apps: the `expo/platform-versions` preset (`withPlatformVersions`) sets ios.deploymentTarget
  and merges the Android SDK and `ios.enableSceneSupport` (iOS 27 SDK apps need
  the UIKit scene lifecycle to launch; Expo 57 opts in, 58 has it built in) into
  expo-build-properties, which sync-tooling installs with `expo install` and the
  contract requires (`package-dep.expo-build-properties`). A bare app's Gradle,
  Podfile and Xcode project are raised by sync-tooling; a missing
  UIApplicationSceneManifest is a manual step.
- `make check-version-pins` holds every macos-runner default, the caller
  fixture's fallback and the doctor's Xcode minimum to the pins, and a package
  test holds the guide's table to them.
- Not built: a job that notices a new stable Xcode or Android SDK. The pins move
  by hand today.
