# Cache keys

Every cache this family writes, what produces the key, and what invalidates it.
Bumping the `native-cache-version` input (default `v1`) invalidates every
native cache at once — including the Android system-image and AVD caches, which
used to bake `v1` in as a literal and so survived every bump, quietly outliving
the stale-AVD failures people bumped it to clear.

## The native dependency hash

`hash` is a 16-hex digest computed by `scripts/ci/native-hash.sh` (wrapped by
`scripts/ci/native-keys.sh`, exposed by the `native-key` composite action). It
is deliberately computable *before* `pnpm install`, so a cache lookup never
waits on a dependency install. It folds together:

1. From `pnpm-lock.yaml`, `importers["."]`: every runtime dependency, plus the
   devDependencies whose name matches
   `^(expo|@expo/|react-native|@react-native|@react-native-community|@config-plugins/|patch-package)`,
   rendered as `name@version` (read with `yq`).
2. A `shasum -a 256` per file (not `hashFiles`) over two sets: the
   **root-level only** (`find -maxdepth 1`) matches of `app.config.*`,
   `app.json`, `Gemfile.lock`, `.mise.toml`, `google-services.json`,
   `GoogleService-Info.plist`; and every file found **recursively** under
   `plugins/`, `modules/` and `patches/`. A nested `app.config.ts` is
   deliberately not picked up — if you have one, add it via
   `native-extra-globs`.
3. The contents of every file matched by the `native-extra-globs` input
   (`test-e2e.yml` input of the same name, threaded into the `native-key` action) —
   space-separated, consumer-relative shell globs, e.g.
   `fastlane/*.rb android/keystores/*`. No recursive `**` (these scripts run
   under macOS's bash 3.2, which has no `globstar`). The glob *string* itself is
   folded in too, so changing the patterns also invalidates the caches.
4. On the **bare** native stack only (`scripts/lib/native-stack.sh`), a
   `shasum -a 256` of every file git tracks under `ios/` and `android/`: a bare
   app's native projects are committed source, so an edit to its `Podfile` or
   `build.gradle` must not restore the previous build. Nothing is added for an
   Expo app, whose keys stay as they were.

## Keys

| Cache | Key | Produced by | Used in |
| --- | --- | --- | --- |
| iOS app (`.app` + `ios/*.xcworkspace`) | `ios-app-{ver}-{os}-{arch}-xcode{x}-{hash}[-env{8hex}]-{configuration}` (exact; `{x}` is the `xcode-version` input or `default`; `-env{8hex}` is a digest of `environment-variables` and is absent when that input is empty, because the `.app` embeds `EXPO_PUBLIC_*` at bundle time; `test-e2e.yml` appends `ios-configuration`) | `native-key` action → `scripts/ci/native-keys.sh` (`ios-key` output) | `test-e2e.yml` job `build-ios`, `actions/cache/restore@v6` + `actions/cache/save@v6`; saved on the default branch only |
| Android debug APK | `android-apk-{ver}-{hash}[-env{8hex}]` (exact; `-env{8hex}` is the same digest of `environment-variables` as the iOS app's, absent when that input is empty, because the APK is built with it published) | `native-key` action → `scripts/ci/native-keys.sh` (`android-key` output) | `test-e2e.yml` job `build-android`, restore + save; saved on the default branch only |
| CocoaPods (`ios/Pods`, `~/Library/Caches/CocoaPods`) | `pods-{ver}-{os}-xcode{xcode}-{hash}` (exact; no restore-keys prefix) | `native-key` action → `scripts/ci/native-keys.sh` (`pods-key` output) | `test-e2e.yml` job `build-ios` ("Restore CocoaPods", then "Save CocoaPods" on the default branch only) and `build-ios.yml` job `build` ("Cache CocoaPods", `actions/cache@v6`); all three skipped on a self-hosted runner, whose local download cache stays warm; a miss is a fresh `pod install` |
| pnpm store | `pnpm-{os}-{sha256 of the consumer's own pnpm-lock.yaml}` (`none` without one), restore-keys prefix `pnpm-{os}-` | `setup` action (path and `lock-hash` from `scripts/ci/pnpm-store-path.sh`) | every workflow that runs `setup` with `install: 'true'`, except on a self-hosted runner, whose local store stays warm; a job that does not install neither restores nor saves it |
| Maestro CLI (`~/.maestro`, excluding `tests/` and `logs/`) | `maestro-{os}-{version}-v2` | `maestro` action (version = its `version` input, pinned to `MAESTRO_VERSION`) | `test-e2e.yml` jobs `ios`, `android`; the action's `save-cache` input, which `test-e2e.yml` sets to save on the default branch only |
| Android system image | `sysimg-{ver}-{api}-default-x86_64` | `test-e2e.yml` job `android` (`{api}` = `android-api-level`) | restore + save over `$ANDROID_SDK_DIR/system-images/android-{api}`; saved on the default branch only; both skipped on a self-hosted runner, whose SDK keeps the image |
| AVD + adb keys | `avd-{ver}-{api}-x86_64-default-hidedialogs` | `test-e2e.yml` job `android` | restore + save over `~/.android/avd/*`, `~/.android/adb*`, saved on the default branch only; a miss bakes a snapshot via `scripts/e2e/android-emulator.sh snapshot-bake`. Both skipped on a self-hosted runner, whose device stays in `~/.android/avd` under a name of the runner's port and this key (`test-{port}-{first 8 hex digits of the key's SHA-256}`, from `scripts/e2e/emulator-port.sh`), so apps with different keys sharing the runner keep a device each; there `scripts/e2e/avd-warm.sh` records this key beside the device and bakes again only when the key differs or no boot snapshot was saved, so the `{ver}` bump reaches it too, and keeps the port's two most recently used devices |
| Playwright browsers | `playwright-{os}-{pwversion}` | `build-web.yml` job `e2e` (version from `scripts/web/playwright-cache-key.sh`, which wraps `scripts/web/playwright-version.sh`) | `build-web.yml` e2e job |
| Which files each story ran (`stories-files-run/`) | `stories-files-run-{working-directory}-{config}-{run id}-{attempt}`, restore-keys prefix `stories-files-run-{working-directory}-{config}-`, so a pull request reads the newest | `scripts/e2e/stories-record.mjs`, from a run of every story with `jest: affected` | `test-stories.yml`: job `summary` saves it on the default branch only, job `jest` restores it on a pull request |
| The app's code as Jest compiled it, for the stories (`{runner temp}/jest-compiled`) | `stories-jest-{os}-{phone}-{working-directory}-{hash of pnpm-lock.yaml, babel.config.*, jest.config.*}`, restore-keys prefix without the hash. Jest checks each file against its source and settings, so an old entry costs time and never a wrong result | Jest, through `story-contract run --jest --cache` | `test-stories.yml` job `jest`, unless `jest-cache` is `false`: every part restores it; part 1 of a full run saves it, on the default branch only and never with a value of `stories-secrets` in it |
| The last commit of the default branch that scanned clean (`{runner temp}/secrets-clean`), where the secret scan starts next | `secrets-clean-{repository}-{branch}-{run id}-{run attempt}`; restore-keys prefix without the run, so the newest of that branch. Lost, the scan starts at the push's previous tip | `scripts/checks/secrets.sh` | `check.yml` job `secrets`, on the default branch only: every run restores the newest and saves its own, after a leak too, when it is the commit before the leak |
| Gradle | managed by `gradle/actions/setup-gradle`, transforms excluded (`gradle-home-cache-excludes`, see below) | that action | `test-e2e.yml` job `build-android` and `build-android.yml`; only the `default-branch` ref writes it, every other ref reads it |
| Ruby gems (the consumer's bundle, in its working directory's `vendor/bundle`) | `ruby/setup-ruby`'s own key with `bundler-cache: true`: the runner image, the Ruby version (read by `scripts/ci/ruby-version.sh`), the working directory and the consumer's `Gemfile.lock` | that action | `setup` action with `ruby-enabled` (`build-ios.yml`, `build-android.yml`, `test-e2e.yml` job `build-ios`, and `publish-store.yml` when its `ruby-enabled` input is on) and `check.yml` job `release`; saved by setup-ruby on a key miss, from any ref |
| OpenAnt (`~/.cache/openant`, `~/.openant/venv`) | `openant-{os}-{hashFiles('.workflows/scripts/security/review-codebase.sh')}` (exact): that script pins the OpenAnt commit, so moving the pin is what rebuilds it | `check-security.yml` job `review-codebase` | that job only, `actions/cache@v6` (restore, then save on a key miss from any ref) |
| mise tools | `jdx/mise-action`'s default key; in the `setup` action followed by `-without-{tools}`, the tools that job skips (`skip-tools`, plus `ruby` with `ruby-enabled`, plus the security scanners `osv-scanner`, `pypi:mobsfscan` and `semgrep` unless the job sets `security-tools`, which only `check-security.yml`'s jobs do), sorted and joined by `-`, so a narrowed job never shares an entry with a full one; nothing skipped (a security job that skips neither Java nor Ruby) is the default key exactly | that action; the suffix from `scripts/ci/mise-skip-tools.sh` (`cache-key-suffix` output) | `setup` and `native-key` actions (`native-key` installs only yq, through `install_args`, which the default key already hashes) |

Notes:

- The `-hidedialogs` suffix on the AVD key is a content marker, not a value read
  from anywhere: the cached snapshot has `hide_error_dialogs 1` and
  `anr_show_background 0` baked in. Change what `snapshot-bake` writes and bump
  the suffix.
- The Maestro cache excludes `~/.maestro/tests` and `~/.maestro/logs`: both are
  per-run CLI output, so a cache that carries them grows run over run and every
  later job restores a blob it never reads. The `-v2` suffix is what makes the
  exclusion take effect on an existing repo — `actions/cache` only *saves* on a
  key miss, so a warm key would keep restoring the fat entry forever. Bump it
  again with any future change to what this cache holds.
- `{ver}` is the `native-cache-version` input, `{os}`/`{arch}` come from the
  runner, and `{hash}` is the native dependency hash above. The system-image and
  AVD keys used to bake `v1` in as a literal while this page and three input
  descriptions all promised the bump reached every native cache; they did not,
  so a stale AVD outlived the bump meant to clear it. `test/workflow-shape.bats`
  now refuses any workflow cache key with a version baked in. The Pods key had
  the same gap from the other side: it carried no `{ver}` at all, and its
  restore prefix `pods-{os}-` matched every older entry, so a bump restored the
  old Pods anyway. The key now carries `{ver}` and `{xcode}`, and there is no
  prefix at all: a prefix hit is not reconciled by `pod install` in a React
  Native app. Pods of another native fingerprint carry Local Podspecs of
  another React Native version, and React Native's own check then fails the
  install on hermes-engine ("differs from the version stored in Pods/Local
  Podspecs"). It happened in Self smoke, where the template's and the bare test
  app's Pods share this repository's caches, and an app meets it on the first
  build after a React Native upgrade. A miss costs a fresh `pod install`, and
  the same entry holds CocoaPods' download cache (`~/Library/Caches/CocoaPods`),
  so the remote pods are downloaded again too. That stays cheap: most of an
  app's pods are local podspecs, and React Native's tarballs are fetched into
  `~/Library/Caches/ReactNative`, which this cache never held. Measured on a
  hosted runner, a miss takes about 90 s against 55 to 65 s for a hit.
- The Maestro CLI key's `-v2` is deliberately **not** `{ver}`: that cache holds
  the CLI, not build output, and nothing about a native rebuild invalidates it.
  It lives in a composite action rather than a workflow, which is also why the
  bats rule above does not reach it.
- The iOS app cache carries the generated `ios/*.xcworkspace` alongside the
  built `.app` because `scripts/native/ios-pack.sh` resolves the Xcode scheme
  from the workspace, and on a cache hit no `expo prebuild` has run. (A bare
  app's workspace is committed; restoring it over itself changes nothing.)
- The Gradle cache leaves out the transforms (`caches/transforms-4`,
  `caches/*/transforms`). setup-gradle keys its large entries on their content,
  and the transforms entry holds the app's own compiled config (an
  `app.config` asset) next to the libraries', so any change to it, the release
  version bump included, made a new 600 MB entry. With the default
  `cache-cleanup: on-success` the entry was saved again on every push, an
  identical commit included. On the template that filled the 10 GB repository
  cache and pushed the 248 MB iOS app out, which then cost a 17 to 23 minute
  macOS rebuild. Rebuilding the transforms instead cost about two minutes of a
  12 to 14 minute Linux Gradle build, measured on two builds of each.
  `cache-cleanup: never` was tried too: it stopped the dependencies entry from
  being saved again but not the transforms, and kept every file it had ever
  restored.
- `test-e2e.yml` saves its caches only on the default branch (`github.ref ==
  inputs.default-branch`, the rule the Gradle cache already followed); every
  branch still restores from them. GitHub keeps a branch's entries in that
  branch's own scope, which the default branch never reads, inside the same
  10 GB per repository. The template's release PR CI, dispatched on every push
  to main, saved the iOS app, CocoaPods and a pnpm store there each time (0.7
  to 1.4 GB a run), and `pr-closed.yml` does not delete a branch's caches, so
  they pushed the default branch's own iOS app out. A PR that changes native
  code now rebuilds it on each of its pushes. The `setup` action's caches
  (mise, Ruby gems, the pnpm store) still save on every branch.
