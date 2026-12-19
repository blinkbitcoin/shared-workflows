# Over-the-air updates

OTA ships a JavaScript-only change to already-installed apps without a store
review. It is **off by default**, and turning it on is a deliberate act: an
update reaches every installed app on the channel within one launch and cannot
be recalled once downloaded.

This page is how the family's OTA pipeline behaves for any Expo app that calls
`publish-ota.yml`, directly or through the CD pipelines. What an app sets (its
signing certificate, its update URL, how it switches channels in a debug menu)
lives in the app's own `docs/ota.md`; the template's is at
[react-native-mobile-template](https://github.com/blinkbitcoin/react-native-mobile-template/blob/main/docs/ota.md).
The store path is [release-runbook.md](release-runbook.md), and the reference
server is [`deploy/ota/`](../deploy/ota/README.md).

## The flow

Every publish, whether one of the three release tiers or a hotfix, is the same
pipeline with a different channel and a different fingerprint baseline:

```mermaid
flowchart TB
  ti["CD / Internal<br/>channel internal"] -->|"the vX.Y.Z-build.N pre-release"| base
  tb["CD / Beta<br/>channel beta"] -->|"the vX.Y.Z release"| base
  tp["CD / Production<br/>channel production"] -->|"the dispatched tag"| base
  th["CD / OTA Hotfix<br/>dispatched channel"] -->|"baseline_tag, or the latest release"| base
  rollback["rollback"] -->|"last good commit, or rollBackToEmbedded"| th

  base["baseline.sh downloads<br/>build-info.json from that release"] -->|"fingerprint.ios, fingerprint.android"| gate{"fingerprint gate"}
  commit["the commit being published"] -->|"@expo/fingerprint"| gate

  gate -->|"mismatch: the native layer moved"| refuse["refuse to publish;<br/>cut a store build instead"]
  gate -->|"match, per platform"| publish["publish.sh: eoas publish<br/>exports bundle + source maps"]
  publish -->|"--branch, --rollout-percentage<br/>(none at 100%)"| server["the update server"]
  server -->|"smoke.sh asks for the manifest"| smoke["runtime version =<br/>each platform's fingerprint"]
  server -->|"on the next launch"| app["the installed binary<br/>on that channel"]
```

The gate runs **before** the publish, where `eoas` exports the bundle, so an
update that cannot be served never gets built. Publishes to one channel never overlap: the
workflow's one job queues per repository and channel
(`shared-workflows-publish-ota-<repository>-<channel>`, `cancel-in-progress:
false`), so an older bundle cannot finish last and overwrite a newer one, and a
third publish queued behind a running one replaces the pending second, leaving
the newest commit to go out next. See
[`publish-ota.yml`](consumer-guide.md#publish-otayml). The rest of this page is the detail behind each box: the channel
per tier under [The channel model](#the-channel-model), the comparison itself
under [The fingerprint gate](#the-fingerprint-gate), and the two dispatched
paths under [Hotfix](#hotfix) and [Rollback](#rollback).

## The toggle

One variable, read in three places:

| Place | Effect when `OTA_ENABLED` is not `true` |
| --- | --- |
| The app's Expo config | `updates: { enabled: false }`: no URL, no certificate, no update check is compiled into the binary |
| The OTA job of each release pipeline (`publish-internal.yml`, `publish-beta.yml`, `publish-production.yml`) | skipped: it runs only when the caller's `ota-enabled` input is true |
| The OTA hotfix caller | the publish job is skipped (`publish-ota.yml`'s own `ota-enabled`) |

The build-time value comes from the `OTA_ENABLED` environment variable. A GitHub
repository *variable* is never automatically an environment variable, so each
release caller forwards it (and `EXPO_UPDATES_URL`) explicitly in the
`environment-variables` input of the pipeline it calls, which hands it on to its
prepare job, on internal to both build jobs, and to its `publish-ota.yml` job.
That last one matters as much as the build: the Expo config is part of the
fingerprint, so the fingerprint gate and `eoas`'s runtime version have to resolve
the same configuration the store build was fingerprinted with, and `eoas` reads
`updates.url` and the `expo-app-id` request header from it (`eoas` 3 refuses to
publish without either). A caller of `publish-ota.yml` alone, such as the hotfix
caller, passes the same object as its `environment-variables`. The same call
passes the OTA inputs the pipeline forwards to its `publish-ota.yml` job:

```yaml
    uses: blinkbitcoin/shared-workflows/.github/workflows/publish-internal.yml@b8a28fe92945c24de872699f64562a1bb7c09f75 # v0.30.0
    with:
      environment-variables: >-
        {"APP_VARIANT":"production",
        "OTA_ENABLED":"${{ vars.OTA_ENABLED }}",
        "EXPO_UPDATES_URL":"${{ vars.EXPO_UPDATES_URL }}",
        "EXPO_APP_ID":"${{ vars.EXPO_APP_ID }}"}
      ota-enabled: ${{ vars.OTA_ENABLED == 'true' }}
      manifest-url: ${{ vars.EXPO_UPDATES_URL }}
```

Without that forwarding the binary would compile with `updates: { enabled: false }`
and no URL while the OTA jobs published happily, a completely silent failure in
which no installed app ever receives an update. Both names are non-secret, which
is what makes `environment-variables` the right channel; it refuses anything
that reads as a credential.

`ota-enabled` is the pipelines' switch for their OTA job, and `publish-ota.yml`
checks the same input again on its own job, so with OTA off the publish is
skipped twice over: belt and braces on the one setting that cannot be undone.

Leaving it off is a supported end state. The rest of the release path works
unchanged; there is simply no OTA job.

## Enabling it: three steps

### 1. Generate your own code-signing key pair

An app commits a code-signing **certificate** and keeps the private key out of
the repository. The template ships a placeholder certificate so that an
`OTA_ENABLED=true` prebuild works out of the box; its private key was generated
and immediately discarded, so it can never sign anything. Replace it before you
publish a single update.

```bash
npx expo-updates codesigning:generate \
  --key-output-directory ./keys \
  --certificate-output-directory ./certs \
  --certificate-validity-duration-years 10 \
  --certificate-common-name "Your App"
mv certs/certificate.pem certs/expo-updates-cert.pem
```

Commit **only** the certificate. Put the pair in the server's secret store,
base64-encoded, as `PRIVATE_EXPO_KEY_B64` and `PUBLIC_EXPO_KEY_B64`
([`deploy/ota/.env.example`](../deploy/ota/.env.example) shows how), and delete
the local copies; `keys/` is gitignored. `updates.codeSigningMetadata` in the Expo config (`keyid: 'main'`,
`alg: 'rsa-v1_5-sha256'`) must match how the key signs; the command above
produces exactly those.

Rolling the pair later requires a new store build: a client only trusts the
certificate baked into the binary it is running.

### 2. Deploy the update server

[`deploy/ota/`](../deploy/ota/README.md) has a Docker Compose deployment of
[xprem](https://github.com/mercuretechnologies/xprem) v3.2.8 (formerly
expo-open-ota, released together with the `eoas` publish tool under one tag),
pinned by digest, with an `.env.example` and the reverse-proxy, storage and
backup notes. Its variables are the server's own, each cited to its source
line.

It runs the server in **simple mode**, the only mode supported for now
([ADR 0028](decisions/0028-ota-simple-mode-now-database-mode-planned.md)):
no database, and **an Expo account is required**. Simple mode is not
independent of Expo:

- It needs an EAS project for the app, and the channels the pipeline publishes
  to (`internal`, `beta`, `production`) created on it, each mapped to the
  branch of the same name.
- **Every publish** is checked at `api.expo.dev`: the server accepts it only
  when the publisher's token and the server's own Expo token belong to the same
  Expo user.
- **Every update check** resolves the channel to a branch through
  `api.expo.dev`, behind a cache. So when Expo is down, publishing stops, and
  once the cache expires installed apps get no update either.
- There is **one publish identity**, that Expo user. Simple mode cannot give
  per-environment publish tokens, where a leaked internal token could not
  publish to production; the GitHub Environments still gate who may run each
  publish, but every environment's token can publish to every channel.

Database mode (Postgres, no Expo account, a publish token per environment) is
planned, not built; the ADR holds the plan and what would trigger it.

### 3. Set the variables and secrets

| Name | Kind | Value |
| --- | --- | --- |
| `OTA_ENABLED` | repo variable | `true` |
| `EXPO_UPDATES_URL` | repo variable | the server's public origin followed by `/manifest`; without `/manifest`, byte-identical to the server's `BASE_URL`. Forward it in `environment-variables` |
| `OTA_CLI_VERSION` | repo variable, optional | an exact `eoas` version, passed as `ota-cli-version` only to override the one this release of shared-workflows pins (`3.2.8`, from `packages/app-tooling/versions.json`); an empty `ota-cli-version` makes `scripts/ota/publish.sh` **refuse to run unpinned**. Pin by the version npm's `latest` dist-tag names, never the highest number: npm also holds a stray `3.3.3` that was never released |
| `EXPO_APP_ID` | repo variable | the app's EAS project id, the same value as the server's `EXPO_APP_ID`; the app config sends it as the `expo-app-id` request header (`updates.requestHeaders`), `eoas` 3 refuses to publish without it, and the smoke check sends it too. Forward it in `environment-variables` |
| `OTA_PUBLISH_TOKEN` | secret | an Expo personal access token of the **same Expo user** as the server's `EXPO_ACCESS_TOKEN` (a robot token has no username, and the server refuses it) |

How the publish pipeline's inputs meet simple mode:

| Pipeline input | Carries | The server reads it as |
| --- | --- | --- |
| `environment-variables`: `EXPO_UPDATES_URL` | the update URL, compiled into the binary and read by `eoas` from the app config | the request's host and path; must be its `BASE_URL` plus `/manifest` |
| `environment-variables`: `EXPO_APP_ID` | the `expo-app-id` header, and the `{appId}` of every upload path | its `EXPO_APP_ID`, simple mode's one app |
| the `OTA_PUBLISH_TOKEN` secret | `EXPO_TOKEN` in `eoas`'s environment (see [The `eoas` call](#the-eoas-call)) | a bearer token it resolves at `api.expo.dev` and compares with its own `EXPO_ACCESS_TOKEN`'s user |

`OTA_PUBLISH_TOKEN` may still be set per GitHub Environment (`internal`, `beta`,
`production`), and every call to `publish-ota.yml`, the pipelines' and the
hotfix caller's, passes `environment:`, so an environment's reviewers still gate
its publish. In simple mode that is the only separation: each environment's
token is a token of the one Expo user, and can publish to every channel.

`EXPO_UPDATES_URL` does double duty: besides being compiled into the binary,
every caller passes it as `manifest-url` so that after each publish the workflow
fetches the manifest a client would fetch, with the same `expo-*` headers, and
fails when it does not come back. A publish that "succeeded" but serves nothing
is otherwise indistinguishable from a working one until a user opens the app.
A 200 alone does not pass: under expo-updates protocol 1 a server that knows
the channel but has nothing for that runtime version answers 200 with a
`noUpdateAvailable` directive. The answer has to be a manifest part for the
runtime version and platform asked for and, at a rollout of 100, for the update
id `eoas` just published (from the `xprem-update-metadata.json` that
`--emitMetadata` writes); a staged rollout may serve the previous update to the
check, so it is not held to the id. The request carries the `expo-app-id`
header `eoas` 3 servers route by, from `EXPO_APP_ID` in `environment-variables`
(or `OTA_APP_ID`).
The check asks for iOS and for Android (`OTA_SMOKE_PLATFORMS`, `ios android` by
default), each under its own runtime version. `runtime-version` is left empty
by the three release pipelines and by `cd-ota-hotfix.yml` (which calls only
`publish-ota.yml`, with `baseline-tag: latest` unless the dispatch names one),
so `scripts/ota/smoke.sh` takes each platform's `fingerprint.ios` or
`fingerprint.android` from the baseline release's `build-info.json`: the
fingerprint of the binary installed on the channel, which the gate has just
proven equal to this commit's. The two fingerprints are computed over different
files and differ, so one platform's is never the other's runtime version. A
baseline with no fingerprint for a platform fails the check, naming it, unless
the publish skipped that platform. A `runtime-version` a caller passes is sent
for every platform, so it suits only an app whose platforms share one runtime
version. So a hotfix (the publish most
likely to be made under pressure) is checked like every other. A baseline with
no fingerprint never gets that far: the fingerprint gate fails on it before the
publish (see [The fingerprint gate](#the-fingerprint-gate)); `smoke.sh` on its
own, run by hand without either value, just omits the runtime version header.

Then rebuild and ship a store build. An OTA update can only reach a binary that
was compiled with `OTA_ENABLED=true` and the right certificate: turning the
variable on does not retrofit apps already in the field.

## The channel model

There is **one binary**, promoted internal, then beta, then production, so the
binary bakes `expo-channel-name: production` (the Expo config's
`updates.requestHeaders`). Internal and beta testers run that same binary; they
reach the other channels at runtime rather than through a different build, with
`Updates.setUpdateRequestHeadersOverride({ 'expo-channel-name': 'beta' })`
followed by a check. An app wires that to a hidden developer menu, for dev and QA
only. The override is per-install and does not survive a reinstall.

`runtimeVersion` is `{ policy: 'fingerprint' }`: the runtime version *is* the
native fingerprint, so a binary can only ever be offered updates built from a
matching native layer.

## The fingerprint gate

Every publish runs `scripts/ota/fingerprint-gate.sh` **before** `eoas` exports. It
computes this commit's iOS and Android fingerprints with the app's own
`@expo/fingerprint` devDependency and compares them, per platform, against
`fingerprint.ios` and `fingerprint.android` in the baseline release's
`build-info.json`. Any mismatch is fatal. A `build-info.json` with no
`fingerprint` block is a failure, not a pass. The gate's inputs are in the
consumer guide under "The OTA fingerprint gate".

This is the most important guard in the release path. An update whose JS expects
a native module the installed binary does not have does not fail politely: it
crashes on launch, for every user on the channel, and the only fix is a new
store build that has to clear review.

**The baseline is a release tag, never a same-run artifact.**
`scripts/ota/baseline.sh` does `gh release download "$TAG" --pattern build-info.json`.
`actions/download-artifact` can only see artifacts from the run it executes in,
so a same-run artifact would compare the commit against itself and the gate
would pass unconditionally. What each caller points `baseline-tag` at:

| Caller | Channel | `baseline-tag` |
| --- | --- | --- |
| Internal | `internal` | the `vX.Y.Z-build.N` pre-release this run just created |
| Beta | `beta` | the `vX.Y.Z` release being promoted |
| Production | `production` | the dispatched `tag` |
| OTA hotfix | dispatched | the `baseline_tag` input, or the latest non-prerelease when empty |

A missing tag, a missing release or a release with no `build-info.json` asset is
fatal, by design.

## Hotfix

A JS-only fix on a channel that already has a store build:

1. Land the fix (or a cherry-pick branch). **If it touches native code, plugins,
   or adds a dependency with a native module, it is not a hotfix**: the gate
   will reject it, and correctly so. Cut a new version instead.
2. Run **Actions → CD / OTA Hotfix** with `channel`, `ref` and a `rollout`
   (default `10`). `baseline_tag` can stay empty; it resolves to the latest
   release.
3. Production requires the `production` environment's reviewer, the same as a
   store release.
4. Watch, then re-run at a higher `rollout` to ramp. The rollout percentage is
   the only brake there is: a downloaded update is already on the device.

## Rollback

There is no "unpublish". Rolling back means publishing something newer that
supersedes the bad update:

| Situation | Action |
| --- | --- |
| Bad update, good previous JS | Publish the previous commit to the same channel at 100%: the hotfix caller, `ref` = the last good sha |
| Bad update, want the store binary's own bundle back | `rollBackToEmbedded` on the channel, or `eoas rollback`; the installed binary runs its baked-in JS |
| Bad **native** build | OTA cannot help. Halt the store rollout (the production caller with `action: halt`) and ship a new build |

Rolling back is a publish like any other: it passes the same fingerprint gate,
and the client only picks it up on its next launch.

## The `eoas` call

`scripts/ota/publish.sh` runs the pinned CLI (`ota-cli-version`, by default the
`OTA_CLI_VERSION` in `packages/app-tooling/versions.json`) from the consumer's
working directory, with the flags `eoas` 3.2.8 defines:

```
EXPO_TOKEN="$OTA_PUBLISH_TOKEN" CI=1 \
  npx --yes eoas@$OTA_CLI_VERSION publish --branch CHANNEL \
  --nonInteractive --disableRepositoryCheck \
  --outputDir <WORKFLOWS_OTA_DIR, relative to the app> \
  --packageRunner "pnpm exec" --emitMetadata \
  [--rollout-percentage N]
```

- **`eoas` exports.** It runs `expo export` itself and has no flag to publish an
  export made beforehand, so there is no export step: the export happens inside
  the publish, after the fingerprint gate. Its output directory, source maps
  included (`eoas` dumps them by default), is uploaded as the
  `ota-export-<channel>` artifact afterwards, even when the publish failed.
- **`--outputDir` is relative** because `eoas` joins it to the project
  directory; the script passes `$WORKFLOWS_OTA_DIR` as a path relative to the
  consumer root.
- **`--packageRunner "pnpm exec"`** runs the app's own `expo`, never one `npx`
  fetches from the registry.
- **`--disableRepositoryCheck`**: with `--nonInteractive` a dirty tree aborts the
  publish, and the job checks this repository out into `.workflows/` inside the
  consumer's checkout.
- **`--emitMetadata`** writes `xprem-update-metadata.json` (the update id
  published per platform) into the output directory; the manifest smoke check
  reads it.
- **The rollout.** `eoas` takes `--rollout-percentage` from 1 to 99 only, and a
  full rollout is the flag left out. So the `rollout` input is 1-100, default
  100: 100 passes no flag, 1-99 passes it, and anything else (0 included, which
  used to be the default and meant nothing) fails before anything is published.
- **The token.** The workflow puts `OTA_PUBLISH_TOKEN` in the publish step's
  environment and the script exports it as `EXPO_TOKEN`, the name `eoas` reads
  for a server that authenticates through Expo: simple mode, the one supported
  now. Database mode would read `EOO_TOKEN` instead
  ([ADR 0028](decisions/0028-ota-simple-mode-now-database-mode-planned.md)).

## Fallback: the hosted service

If the self-hosted server does not work out, the fallback is Expo's hosted
update service (EAS Update). It changes `EXPO_UPDATES_URL` and the publish CLI
(`eas update` rather than `eoas`), so `scripts/ota/publish.sh` would need a
second implementation behind the same interface. Everything else (the toggle, the channel model, the fingerprint gate,
the baseline-tag contract, the callers) is unchanged, because none of it knows
which server it is talking to.
