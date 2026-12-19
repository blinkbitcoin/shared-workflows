# 0029. iOS E2E builds an Expo app as Release, a bare app as Debug

- **Status:** Accepted
- **Date:** 2026-12-11

## Context

`test-e2e.yml` builds the iOS E2E app in the configuration its
`ios-configuration` input names. Until this record the default was Debug: the
app loads its JavaScript from Metro, through the Expo dev client (expo-dev-launcher).
The template had already moved its own iOS E2E to Release
([app-0010](app-0010-ios-e2e-release-build.md)), because the Debug path "never
ran twice in a row on a runner"; the workflow default stayed Debug.

What the dev client does on launch, read in expo-dev-launcher 58.1.0
(`ios/EXDevLauncherController.m`, `ios/Manifest/EXDevLauncherManifestParser.m`):

1. The deep link names Metro's URL. Before any JavaScript, the dev client asks
   it for the app's manifest: a `HEAD`, then a `GET`.
2. Both requests carry a timeout of `EXDevLauncherDefaultRequestTimeout`, a
   constant of 10 seconds. Every way the dev client loads an app uses it: the
   deep link, the last opened app and the default URL. No launch parameter,
   app setting or environment variable changes it.
3. Expo's server answers the manifest only after it has resolved the app's
   runtime version (`@expo/cli` 58.1.23,
   `resolveRuntimeVersionWithExpoUpdatesAsync`): it runs
   `expo-updates runtimeversion:resolve` on every request, with no cache. For
   an app whose runtime version is `{ "policy": "fingerprint" }`, as the
   template's is, that fingerprints the project each time.
4. A request that times out ends on the dev client's "There was a problem
   loading the project" screen. Nothing asks again.

Measured on the template (Expo SDK 58.1.2):

| Where | The manifest request |
|---|---|
| A developer's laptop (18 cores) | 0.7-1.2 s |
| A hosted macOS runner, nothing else running (the warm-up before launch) | 6.5 s and 7.6 s, in two runs |
| The same runner at launch, beside the simulator, the screen recording, the log stream and Maestro | over 10 s, every time: Self smoke runs 48774560729 (one try) and 48785510416 (three tries, the link opened again after 30 and 60 s) |

A larger app has more to fingerprint, so it misses the 10 seconds by more.

Things tried, and why they are not the fix:

- **Opening the link again** (run 48785510416): all three requests timed out,
  and each opening cost about four minutes of Maestro answering the "Open"
  prompt. Removed.
- **Opening the dev client at the bundle URL**, so it skips the manifest: the
  bundle's `HEAD` answers in 0.08 s with `application/javascript`, which the
  dev client takes for a plain bundle, and the JavaScript loaded. But with no
  manifest, Expo Router read the bundle's path as the screen to open and showed
  "Not found".
- **A longer timeout**: only by patching expo-dev-launcher's native code in
  each app, a copy every Expo update can break.
- **Caching the runtime version**: neither `@expo/cli` nor expo-updates has a
  switch for it (`EXPO_UPDATES_FINGERPRINT_OVERRIDE` reaches only the
  fingerprint a build embeds). The same slowdown is reported upstream,
  unanswered: [expo/expo discussion
  #28152](https://github.com/expo/expo/discussions/28152), about a minute
  before bundling starts, on every launch.

How others run E2E against an Expo app:

- Expo's own E2E guide for EAS Workflows builds with an `e2e-test` profile
  (`withoutCredentials`, `ios.simulator`, an APK on Android) that does not set
  `developmentClient`, so the build has no dev client
  ([docs](https://docs.expo.dev/eas/workflows/examples/e2e-tests/)); Expo's
  [Using E2E](https://docs.expo.dev/guides/using-e2e/) guide starts from
  `npx expo run:ios --configuration Release`.
- Detox setups for Expo apps with the dev client test the Release build, since
  the Debug build opens the dev client instead of the app
  ([an example](https://zenn.dev/mkazutaka/articles/aa5933fdabcdab);
  [expo/expo#28918](https://github.com/expo/expo/issues/28918)).

## Decision

`ios-configuration` defaults to empty, and an empty value chooses by the app's
native stack (`scripts/e2e/ios-configuration.sh`, in `test-e2e.yml`'s
build-ios job, before the cache keys that carry it):

- **An Expo app: Release.** The app embeds its bundle and starts on
  `simctl launch`: no Metro, no dev client, no manifest, nothing on a timer.
  `dev-client` is forced off for the iOS jobs, as it already was for Release.
  The app passes the values its E2E needs, such as its mock API's URL, in
  `environment-variables`: a Release bundle reads `.env.production`, and an
  exported variable wins over it.
- **A bare app: Debug.** The 10 seconds belong to Expo's dev client, which a
  bare React Native app does not have: its Debug build loads its bundle from
  Metro directly. Debug also keeps the `__DEV__` code (test helpers, mock
  switches, a local API address) an existing bare app's E2E may rely on, and
  its `.env` files as they are, so moving it would change what its suite runs
  against for no gain.
- A caller that names a configuration gets it as given: `Debug` for an Expo app
  on a self-hosted Mac fast enough to answer the manifest in time, or a bare
  app's own configuration name.
- Android keeps Debug with the dev client: its E2E passes on a hosted runner
  (run 48785510416: Metro served the bundle 6 s after launch).
- The scripts' own default for a local run, `WORKFLOWS_IOS_CONFIGURATION` in
  `scripts/lib/e2e-app.sh`, stays Debug: on a developer's machine the manifest
  takes about a second.

## Consequences

An Expo app's iOS suite tests the build closest to the one that ships, and no
longer the Metro development path; Android still covers that. An Expo caller
that relied on the Debug default and on values from `.env.development` passes
them in `environment-variables` instead, a breaking change in the release that
makes this the default; a bare caller sees no change. The choice is made where
the stack is known, in the build job, so the iOS job reads the build job's
output, never the raw input. The iOS cache key already carries the
configuration, so the first Release run builds once and is cached after that.

What is run for real: Self smoke runs both stacks on hosted runners. The
template, an Expo app, takes the Release default; `react-native-mobile-template-bare`,
a bare React Native test app in the same owner, takes the Debug default and
loads its bundle from `react-native start`, with no dev client. Each passes no
`ios-configuration`, so each runs what a caller of its stack gets. Each also
goes through Prepare and an unsigned `build-ios.yml`, the Release archive and
its verifier, so the bare release path is built for real too. The scripts'
tests against fakes and the `consumer-bare` fixture cover the rest.
