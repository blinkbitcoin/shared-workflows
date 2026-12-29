<!--
Env contract for scripts/native/* and scripts/e2e/*. Every variable is optional
and defaulted; a consumer sets only what differs.

This table lives here and nowhere else. An earlier note said it was copied into
docs/consumer-guide.md and to keep the two in sync - it never was, and there is
nothing there to sync with. The guide covers the consumer-facing half of this
surface (the E2E hooks contract, suite-timeout-minutes); the variables below are
for someone running these scripts directly.
-->

# Native build and E2E device scripts

Two families, one env contract:

- `scripts/native/*` turns a checkout into a runnable app (`prebuild.sh`, `pods.sh`, `ios-build.sh`, `ios-pack.sh`, `android-build.sh`). What differs between an Expo app and a bare React Native app lives under `scripts/native/expo/` and `scripts/native/bare/`, four entry points each (`prebuild.sh`, `app-config.sh`, `metro-start.sh`, `fingerprint.sh`); `scripts/lib/native-stack.sh` resolves the consumer's stack (`WORKFLOWS_NATIVE_STACK_INPUT`, the workflows' `native-stack` input, else detected) and runs the right one. `prebuild.sh` and `metro-start.sh` here are thin dispatchers to it.
- `scripts/e2e/*` drives a device and the Maestro suite (`metro-start.sh`, `metro-wait.sh`, `ios-simulator.sh`, `android-emulator.sh`, `app-launch.sh`, `maestro-bound.sh`, `maestro-suite.sh`, `ios-maestro.sh`, `android-maestro.sh`, `collect-forensics.sh`), plus the ones the workflows call around them: `ios-configuration.sh` (the iOS E2E app's Xcode configuration, by the native stack), `env-publish.sh`, `run-hook.sh` (the consumer's setup/teardown hooks), `step-timeout.sh` (the step bound derived from `suite-timeout-minutes`), `mock-api-start.sh` and `mock-api-stop.sh` (the consumer's mock API), `emulator-port.sh` (the Android emulator's port and device name) and `avd-warm.sh` (whether a self-hosted runner's virtual device needs a new snapshot).

All of them run from the repo that hosts these scripts and act on the *consumer*
checkout resolved by `consumer_root` (`$GITHUB_WORKSPACE/$WORKING_DIRECTORY`).

## Prerequisites

On the machine running these scripts: `bash`, `node` and `git` (the stack
resolver), `pnpm`, `curl`, `jq` (`ios-simulator.sh pick` parses `simctl list -j`),
`yq` on the Expo stack (via `scripts/lib/expo-config.sh`), and `maestro` on `PATH` or in `~/.maestro/bin`
(`scripts/ci/maestro-install.sh` puts it there). Platform-specific: `xcodebuild`
+ `xcrun` and CocoaPods (`pod`, or `bundle` when the consumer has a `Gemfile`)
for iOS; `adb` and a JDK for Android. Optional: `xcbeautify` or `xcpretty` to
format the Xcode log, `timeout`/`gtimeout` for `maestro-bound.sh` (there is a
pure-bash fallback).

## Env contract

| Variable | Default | Meaning |
| --- | --- | --- |
| `WORKFLOWS_PLATFORM` | (none) | `ios` or `android`, used when a script is called without its positional platform argument. |
| `WORKFLOWS_XCODE_VERSION` | (none) | Xcode version; `select-xcode.sh` publishes its `DEVELOPER_DIR` (the pinned `IOS_XCODE_VERSION` when empty) for every later step. |
| `WORKFLOWS_NATIVE_STACK_INPUT` | (detect) | `expo` or `bare`; empty detects the stack (`scripts/lib/native-stack.sh`). |
| `WORKFLOWS_APP_ID` | the stack's `app-config.sh`: `expo config` → `ios.bundleIdentifier` / `android.package`, or the bare app's `PRODUCT_BUNDLE_IDENTIFIER` / `applicationId` plus its debug `applicationIdSuffix` | Application id under test. The Expo config already carries any variant suffix, so nothing is appended. |
| `IOS_BUNDLE_ID` / `ANDROID_PACKAGE` / `IOS_SCHEME` | (none) | Both stacks' `app-config.sh` answer these as given, before reading the app: `test-e2e.yml` exports its `ios-bundle-id`, `android-package` and `ios-scheme` inputs under these names. `WORKFLOWS_APP_ID` still wins over both for the app id. |
| `WORKFLOWS_ANDROID_VARIANT` | `debug` | The bare stack's `android-package`: `debug` appends the debug build type's `applicationIdSuffix` (the id `assembleDebug` installs, which every E2E script wants); `release` answers the bare `applicationId`. Anything else fails. |
| `WORKFLOWS_IOS_CONFIGURATION` | `Debug` | Xcode configuration of the iOS E2E app (`scripts/lib/e2e-app.sh`), chosen in `test-e2e.yml`'s build-ios job by `ios-configuration.sh`: the `ios-configuration` input when it is set, otherwise Release for an Expo app and Debug for a bare one (decision 0029). `Debug` here is a local run's default, where an Expo dev client's manifest answers in time: `ios-build.sh` builds it and the app lands in `ios/build/Build/Products/<configuration>-iphonesimulator`. `Release` embeds the JS bundle, so `app-launch.sh ios` does not wait for Metro, and the `ios` job neither starts nor waits for it and runs with `WORKFLOWS_DEV_CLIENT=false`. |
| `WORKFLOWS_DEV_CLIENT` | `true` | Launch through the `expo-development-client` deep link and start Metro with `--dev-client`. Set `false` for a standalone build, and for a bare app (no dev-client launcher). |
| `WORKFLOWS_MAESTRO_FLOWS` | `.maestro` | Flows directory, consumer-relative. `config.yaml` inside it is passed as `--config` when present. |
| `WORKFLOWS_MAESTRO_INCLUDE_TAGS` | (none) | Passed as `--include-tags` only when set; the consumer's `config.yaml` normally carries `includeTags` already. |
| `WORKFLOWS_MAESTRO_EXCLUDE_TAGS` | (none) | Passed as `--exclude-tags` only when set. |
| `WORKFLOWS_SUITE_TIMEOUT_MINUTES` | `10` | Per-attempt bound enforced inside the script (`maestro-bound.sh`), so forensics still run on a hang. |
| `WORKFLOWS_SIM_NAME` | (none) | The simulator `ios-simulator.sh pick` uses: the available device of that name on the pinned iOS SDK's runtime, booted or not, and no other; it fails naming it when there is none. A self-hosted Mac running several runners sets it in each runner's `.env`, `<name>-<i>` (`scripts/runner/adapters/host.sh`, and `docs/runners.md`, "Modes"), so two jobs never share a simulator. Unset, pick prefers a booted iPhone, then the newest. |
| `WORKFLOWS_EMULATOR_PORT` | `5554` | The Android emulator's console port, which `emulator-port.sh` hands `test-e2e.yml`'s two emulator steps with the device's name (`test` at 5554, else `test-<port>`); even, 5554 to 5584, the range `android-emulator-runner` accepts. A self-hosted Linux machine running several runners sets it in each runner's `.env`, `5554 + 2 * (i - 1)` (`docs/runners.md`, "Self-hosted Linux runner"), so two jobs never share an emulator or a virtual device. |
| `ANDROID_SERIAL` | (none) | adb's own variable: the device a bare `adb` talks to. `android-maestro.sh` passes it to Maestro as `--device` when set. A self-hosted Linux runner's `.env` sets it to `emulator-<WORKFLOWS_EMULATOR_PORT>`, because the machine's one adb server sees every emulator. |
| `WORKFLOWS_METRO_PORT` | `8081` | Metro port; also the port reversed into the Android emulator. On another port (a checkout's own, from `ports`), `app-launch.sh` points a bare Android debug build at it through its `debug_http_host` preference, so one build built for 8081 serves every checkout. `WORKFLOWS_PORT_OFFSET` is added to it. |
| `WORKFLOWS_PORT_OFFSET` | `0` | A whole number added once to `WORKFLOWS_METRO_PORT` and `WORKFLOWS_MOCK_API_PORT` (an empty mock API port stays empty) when the E2E contract is sourced (`scripts/lib/e2e-ports.sh`); `WORKFLOWS_PORTS_RESOLVED=1` marks the ports as already moved, so a script sourcing the contract again, or run by one that did, does not add it twice. A self-hosted runner `i` on a Mac with several sets `100 * (i - 1)` in its `.env` (`scripts/runner/adapters/host.sh`), and no workflow sets it, so a job-level port never cancels it. Anything but digits fails. Nothing bakes a port into the app, since the build and the test job can run on different runners: on iOS `app-launch.sh` passes the moved ports as launch arguments, `-WORKFLOWS_MOCK_API_PORT <port>` (when the mock API is on) and `-WORKFLOWS_METRO_PORT <port>`, which React Native's `Settings.get` reads from `NSUserDefaults`, plus `-RCT_jsLocation localhost:<Metro port>` on a debug launch without the dev client, bare or Expo, which `RCTBundleURLProvider` reads as the packager's address (a dev client opened by deep link gets none; its URL carries Metro's port). `maestro-suite.sh` passes both as `-e WORKFLOWS_MOCK_API_PORT=<port>` (when set) and `-e WORKFLOWS_METRO_PORT=<port>`, for a flow's `launchApp` arguments. `make test-launch-arguments` is the proof that both routes reach an app: it launches a one-file iOS app on a simulator of its own, both ways, and reads the values back from its `NSUserDefaults` with the pinned Maestro (`scripts/self/test-launch-arguments.sh`; Xcode required, so not part of `make check`). On Android the moved Metro port reaches the app the way a checkout's own port does (`WORKFLOWS_METRO_PORT` above: `app-launch.sh` writes it into the debug build's `debug_http_host`, at 10.0.2.2 on an emulator), and `android-emulator.sh` reverses each moved port onto itself; no reverse maps a base port onto a moved one, so an app reaches the moved mock API only through the port it is given, as a flow's `WORKFLOWS_MOCK_API_PORT`. |
| `WORKFLOWS_METRO_WAIT_SECONDS` | `180` | How long `metro-wait.sh` waits for Metro to report `packager-status:running`, in real seconds measured on the clock (polled every 2s; the last poll may run past it by its own 5s timeout at most). No workflow sets it; it is there for the tests and for a slow local machine. A Metro whose pid has exited fails at once instead. |
| `WORKFLOWS_MOCK_API_PORT` | `8082` | Host-side mock-API port also reversed into the Android emulator by `android-emulator.sh prepare`. The template's port base (8080) plus its mock-API offset, as Metro's default is offset 1. Set it empty to reverse nothing but Metro. `WORKFLOWS_PORT_OFFSET` is added to it. |
| `WORKFLOWS_OUT` | `${RUNNER_TEMP:-/tmp}/workflows` | Every artifact this family writes: `metro.log`, `metro.pid`, `sim-udid`, `<scheme>.app.tar`, `maestro/`, `forensics/`, videos. |
| `MOCK_API_COMMAND` | (none) | What `mock-api-start.sh` runs, from `test-e2e.yml`'s `mock-api-command` input: started in the background in the consumer's working directory with `MOCK_API_PORT` set to `WORKFLOWS_MOCK_API_PORT`, in its own process group, and waited for with `wait-for-http.sh` on that port (`WORKFLOWS_MOCK_API_WAIT_SECONDS`, default 60, real seconds on the clock). `mock-api-stop.sh` stops the group. The pid file and the log are `mock-api.pid` and `mock-api.log` in `WORKFLOWS_OUT`. |
| `WORKFLOWS_E2E_SETUP_SCRIPT` | (none) | **Local runs only.** Consumer-relative script run before the suite (e.g. start a mock API), from inside `ios-maestro.sh`/`android-maestro.sh`. A missing file is fatal. In CI the same hooks run as workflow steps on the host from `test-e2e.yml`'s `e2e-setup-script` input, and nothing sets this variable; setting both runs the hook twice. |
| `WORKFLOWS_E2E_TEARDOWN_SCRIPT` | (none) | **Local runs only**, same contract as above (`test-e2e.yml`'s `e2e-teardown-script` is the CI path). Runs after the suite, pass or fail. |
| `WORKFLOWS_ANDROID_ABIS` | `x86_64` | `-PreactNativeArchitectures` for `android-build.sh`. CI emulators are x86_64; set `arm64-v8a` to run against an Apple-silicon emulator locally. |

`$WORKFLOWS_OUT/run-start` is stamped once, by whichever script sources
`scripts/lib/e2e-env.sh` first; `collect-forensics.sh` selects iOS crash reports
newer than it.

`WORKFLOWS_SIM_UDID` is produced, not consumed: `ios-simulator.sh pick` writes it to
`$GITHUB_ENV`, to `$GITHUB_OUTPUT` as `udid`, and to `$WORKFLOWS_OUT/sim-udid` so a
later step (or a local shell) finds the device without env plumbing.

**`APP_VARIANT` must not be `production` for E2E.** The app id, the scheme and
the flows all follow the development variant; a production config produces an app
id the flows' `${APP_ID}` never matches.

## Order

iOS:

```
prebuild.sh ios (expo prebuild | the committed ios/ checked) → pods.sh → ios-build.sh → ios-pack.sh
ios-simulator.sh pick → metro-start.sh (expo start | react-native start) [Debug only] → ios-simulator.sh wait
  → ios-simulator.sh install "$WORKFLOWS_OUT/<scheme>.app.tar"
  → metro-wait.sh ios [Debug only] → app-launch.sh ios → ios-maestro.sh
  → collect-forensics.sh ios
```

`[Debug only]`: with `WORKFLOWS_IOS_CONFIGURATION=Release` the bundle is in the
app, so the `ios` job skips its "Start Metro" and "Wait for Metro" steps.

Android (`android-maestro.sh` is the single-line entry for
`reactivecircus/android-emulator-runner`'s `script:` and does the last five
steps itself):

```
prebuild.sh android (expo prebuild | the committed android/ checked) → android-build.sh
metro-start.sh (expo start | react-native start) → metro-wait.sh android
  → android-maestro.sh   # prepare, record, launch, suite, forensics
```

## Local runs

`@blinkbitcoin/app-tooling` ships copies of `ios-maestro.sh`,
`android-maestro.sh`, `app-launch.sh`, `ios-simulator.sh`,
`android-emulator.sh`, `collect-forensics.sh`, `maestro-bound.sh`, `maestro-suite.sh` and `wait-for-http.sh` under
`e2e/` (with `lib/e2e-env.sh` and the `lib/shared-env.sh` and `lib/e2e-*.sh`
files it sources, `lib/expo-config.sh`, `lib/native-stack.sh` and
each stack's `native/<stack>/app-config.sh`), so an app runs the
suite on a laptop with the scripts CI runs, from its own root:
`ios-simulator.sh pick`, `app-launch.sh ios`, `ios-maestro.sh` on iOS, and
`android-maestro.sh` on Android. Two things differ from CI and are handled
here rather than in each app:

- Metro started by the developer (`pnpm start`) writes no `metro.log`. When
  Metro answers `/status` on `WORKFLOWS_METRO_PORT`, `app-launch.sh` opens the
  deep link without waiting for the bundle receipt; with nothing answering it
  still fails.
- Arguments to `ios-maestro.sh` and `android-maestro.sh` are appended to
  `maestro test`, so one run can be narrowed (`--include-tags smoke`).

## Notes

- `maestro-bound.sh` is sourced, not executed: `bounded_maestro SECONDS CMD...`
  returns 124 on a timeout. It uses `timeout`/`gtimeout` when present and a
  pure-bash watchdog otherwise (a stock Mac has neither).
- `maestro-suite.sh` is sourced too, and holds the suite run both platform
  scripts share: `prepare_maestro_suite` (driver startup timeout, the consumer
  root, the flows and output directories) and `run_maestro_suite PLATFORM
  DISPLAY_NAME [DEVICE_ARGUMENT...] -- [MAESTRO_TEST_ARGUMENT...]` (the
  `maestro test` command line, the bound, the retry and the check that flows
  ran). `ios-maestro.sh` and `android-maestro.sh` keep only their own device
  steps around those two calls.
- The Maestro suite is retried once on a real failure, never after a 124: a hung
  driver only burns the step's `timeout-minutes` a second time.
- `collect-forensics.sh` always exits 0.
- `metro-wait.sh` prewarms **the** bundle the app will ask for, not a
  lookalike: it reads `launchAsset.url` out of the dev server's manifest
  (`GET /` with `expo-platform` and `accept: application/json`) and re-anchors
  its path on the local base. Metro keys its graph cache on the full option set
  in the URL, so a hand-built one that omits `transform.bytecode`,
  `transform.routerRoot` or `unstable_transformProfile` warms a second graph
  and the first real launch still builds from cold. Without `jq`, or when the
  manifest cannot be read, it falls back to the hand-built URL behind a
  `::warning::`. A bare app's Metro serves no manifest, so on the bare stack it
  prewarms `index.bundle` for the platform directly. Evidence it worked: one `Bundled` line in `metro.log` for the
  prewarm, and a first launch served in tens of milliseconds.
- Stop Metro with `kill -TERM -"$(cat "$WORKFLOWS_OUT/metro.pid")"` (note the leading
  `-`: the pid is a process-group id). Killing the pid alone reaps the pnpm
  wrapper and leaves node holding the port.
- The Xcode scheme is the `ios/*.xcworkspace` name. On the Expo stack it is
  cross-checked against `expo-config.sh ios.scheme-name`, and a mismatch prints
  a `::warning::`; on the bare stack there must be exactly one workspace.
