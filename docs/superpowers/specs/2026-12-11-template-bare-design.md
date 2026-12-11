# A bare React Native test app for Self smoke

Date: 2026-12-11. Approach chosen by the user: its own repository (A below).

## Why

`test-e2e.yml` builds a bare React Native app's iOS E2E as Debug and an Expo
app's as Release (decision 0029). Only the Expo path runs on a real runner
today: Self smoke runs the template, an Expo app. The bare path (committed
`ios/` and `android/`, no dev client, Debug loading its bundle from Metro
directly, `react-native start`, the bare fingerprint, the identifiers read out
of the native projects) is covered only by script tests against fake tools
and by `test/fixtures/consumer-bare`, a skeleton that cannot be built. The
first real run of that path would otherwise be blink-mobile's own CI.

Success: Self smoke, from a branch of this repository, builds and runs a real
bare app's E2E on hosted iOS and Android runners and passes, so a change that
breaks the bare stack fails here, before any bare app pins it.

## Goals

- A new public repository, `react-native-mobile-template-bare`, in the same
  organisation as this one: the template's name with the stack as a suffix,
  so the pair sorts together (chosen by the user). Public, like the template, so Self smoke checks it
  out with `github.token` and needs no extra secret.
- A bare React Native app in it, at the newest React Native release past the
  7-day cooldown (0.88.x today), created with the React Native community CLI,
  `ios/` and `android/` committed. pnpm and mise, as the template uses.
- Adopted the way an existing bare app is: `sync-tooling --native-stack bare`
  and `docs/adopting-an-existing-repo.md`, so its setup also tests that path.
  Where the adoption doc is wrong or missing a step for a fresh bare app, the
  doc is fixed in this repository, in the same change.
- Thin callers like the template's: a `ci.yml` calling `check.yml`,
  `test-unit.yml` and `test-e2e.yml` at `@v0`, with its Contract job.
- An app just big enough to exercise what differs on the bare stack, each
  with a Maestro flow:
  - launch: the first screen shows, and shows it is a development build
    (`__DEV__` true), which proves the Debug default;
  - navigation to a second screen and back;
  - a deep link opening the second screen, through the app's own URL scheme;
  - the mock API: the app reads the mock API's port from its launch arguments
    (React Native `Settings`, as the guide documents) and shows a value
    fetched from it, with a mock API command like the template's.
- The app follows the family's rules for an app: a sibling test per source
  file, 100% coverage, silent tests, `main(argv, io)` for any script.
- Self smoke runs it: Checks (with its Contract job), Unit and E2E, as three
  bare jobs beside the template's, each calling the workflow at this commit
  against `${{ github.repository_owner }}/react-native-mobile-template-bare`. E2E's
  `ios` and `android` follow the same inputs as the template's E2E job (iOS
  only when asked; Android on the schedule and by default). New dispatch
  inputs `bare-repository` and `bare-ref`, defaulting to that repository and
  its default branch, and a `bare` boolean (default on) that gates all three
  bare jobs.
- Docs in the same change: the consumer guide's Self smoke section,
  `docs/decisions/0029`'s "what is run for real" paragraph, README/AGENTS
  where they list what Self smoke covers, and `test/self-workflows.bats`
  assertions for the new job.

## Non-goals

- A starting point for new apps, despite the name (the user's choice: test
  target only). It is not marked as a GitHub template, and its README says it
  is Self smoke's bare test target and that new apps start from the Expo
  template.
- The release pipeline for it: Prepare, signing, stores, OTA, web, store
  notes. Self smoke runs Checks, Unit and E2E on it, not Prepare or the
  unsigned iOS build.
- Build-time secrets for bare apps (react-native-config's `ENVFILE`): a
  separate design.
- Replacing `test/fixtures/consumer-bare`: the fixture stays, held to the
  guide by the contract tests; the app is what runs.

## Anti-goals

- A second product to maintain. Keep it to the four flows above and the
  fewest dependencies: no navigation library, no state library; screens
  switched with React state and `Linking`.
- A red Self smoke that only says the test app drifted. Dependabot keeps it
  inside the freshness rule (runtime dependencies at most 30 days old,
  development tools 90), with the same cooldowns as this repository (a patch
  waits 1 day, a minor or major 7).

## Constraints

- No organisation name in new names, paths or defaults: the repository name
  is generic and Self smoke's default takes the owner from
  `github.repository_owner`.
- Creating the repository and pushing to it while building are approved by
  the user. The user is an organisation member, and members may create
  public repositories.
- Dispatching Self smoke with `ios=true` costs macOS minutes: asked first.
- Never touch blink-mobile's checkout.

## Approaches

- **A. Its own repository (chosen).** Same shape as the template, so Self
  smoke reaches it through `repository` and `ref` with nothing new in
  `test-e2e.yml`. It meets the workflows as blink-mobile does: a separate
  checkout, its own contract check, set up by `sync-tooling`. Cost: a second
  repository to keep current.
- **B. Inside this repository** (`test/apps/bare/`, run with
  `working-directory`). One PR, versioned with the workflows, but the Xcode
  and Gradle projects and a React Native lockfile come under this
  repository's spell, secret, dependency-age and security gates, and it is
  not a separate consumer, so the contract is not tested as a bare app meets
  it.
- **C. Generated in each run** (`react-native init` in the job). Nothing to
  keep current, but it has no flows of its own, depends on the network, and
  `test-e2e.yml` takes a repository, not a generated directory. Dropped.

## How the pieces meet (settled from the repository)

- **The E2E ports.** As the consumer guide documents: on iOS the app reads
  `WORKFLOWS_MOCK_API_PORT` with React Native's `Settings.get`, and a Debug app
  launched plainly is given `-RCT_jsLocation` for Metro by `app-launch.sh`. On
  Android `app-launch.sh` sets Metro's address and reverses the ports, and the
  app falls back to `http://localhost:8082`, the mock API's base port. No
  native code and no library.
- **The bare E2E job's inputs.** No `environment-variables` (a bare app has no
  `EXPO_PUBLIC_` values; its API address comes from the ports above), no
  `dev-client` (false, as a bare app has none), no `ios-configuration` (the
  stack chooses Debug). `mock-api-command` runs the app's own mock API script.
  Android runs Debug with Metro, as for every app.
- **The mock API.** A small Node script in the app, `scripts/mock-api.mjs`,
  started by a `dev:api` package script like the template's. It follows the
  family's rule for a script (`main(argv, io)`, a sibling test at 100%) and
  listens on `WORKFLOWS_MOCK_API_PORT`, default 8082.
- **Versions while #260 is unreleased.** `sync-tooling` and the bare defaults
  are not on `main` yet. The app's callers pin `@v0` and its package the
  released app-tooling, as the template's will; until #260 is released, the
  app takes the unreleased package the same way the template's PR #151 does,
  and its own Contract job is red for the same reason #151's is. Self smoke
  from this branch calls the workflows at this branch's commit, so it is the
  proof until then. After the release, both move to it together.
- **Freshness.** A fresh `react-native init` takes the newest releases, inside
  the rule. An exception, where one is ever needed, goes in the app's
  `app-tooling.json` with its reason, as the rule allows.

## Order

1. This repository, on a branch stacked on #260: Self smoke's bare job and
   inputs, their tests and docs. Its default points at a repository that does
   not exist yet, so it lands after step 2.
2. The new repository: created, the app, its flows and tests, its callers,
   adopted with `sync-tooling`; its own CI green on Linux.
3. One Self smoke dispatch with iOS and Android against it (asked first), and
   the result in the PR.

## Left to the builder

The app's screen text and layout, the URL scheme's name, the mock API's
endpoint and payload, the bundle identifier and Android package (generic, no
organisation name), and how the flows are split into files.
