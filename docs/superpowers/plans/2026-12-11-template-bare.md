# react-native-mobile-template-bare Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A small bare React Native app in its own public repository, which Self smoke runs Checks, Unit and E2E against on hosted runners, so the bare stack is exercised for real.

**Architecture:** Two repositories. The app, `react-native-mobile-template-bare`, is generated with the React Native community CLI, adopted with this repository's `sync-tooling` pinned to #260's commit, and carries four Maestro flows and a Node mock API. This repository (`feat/bare-test-app`, stacked on #260) gains three bare jobs in `self-smoke.yml`, with their tests and docs.

**Tech Stack:** React Native 0.88.x (bare, community CLI), TypeScript, Jest with `@testing-library/react-native`, `node:test`, Maestro 2.12, pnpm 12, mise, GitHub Actions, bats.

**Spec:** `docs/superpowers/specs/2026-12-11-template-bare-design.md` (this worktree).

## Global Constraints

- Repository: `react-native-mobile-template-bare`, public, in the same organisation as `react-native-mobile-template`; not marked as a GitHub template. Creating it and pushing to it are approved.
- Local checkout of the app: `/Users/jonas/Dev/blink/react-native-mobile-template-bare`. Never touch `/Users/jonas/Dev/blink/blink-mobile`.
- No organisation name in new names, identifiers or defaults: bundle identifier and Android package `com.example.rnmtbare`, URL scheme `rnmtbare`, project and scheme `RNMobileTemplateBare`, display name `RN Mobile Template Bare`; Self smoke's default repository is built from `github.repository_owner`.
- React Native: the newest 0.88.x release at least 7 days old (`npm view react-native time`). Every dependency: a patch at least 1 day old, a minor or major at least 7; runtime dependencies at most 30 days behind the newest, development tools at most 90.
- No navigation library and no state library. Dependencies beyond the CLI template: `@testing-library/react-native` and what `sync-tooling` adds.
- The family's app rules (shared-workflows `AGENTS.md`, "Rules every app of the family follows"): a sibling test per source file, 100% lines, branches, functions and statements, silent tests, `main(argv, io)` for a script.
- Mock API: `scripts/mock-api.mjs`, started by the package script `dev:api` (`node scripts/mock-api.mjs`), port from `WORKFLOWS_MOCK_API_PORT`, default `8082`, endpoint `GET /greeting` answering `{"message":"Hello from the mock API"}`.
- The app's API address: on iOS `Settings.get('WORKFLOWS_MOCK_API_PORT')` when non-empty, otherwise `http://localhost:8082`.
- In this repository: every rule in `AGENTS.md` (no inline shell, `|| fail` on every assertion, docs in the same change, conventional commits with scope `self` or `docs`). Commit by path only. Pushing `feat/bare-test-app` and opening its PR are asked first. A Self smoke dispatch with `ios=true` is asked first.
- iOS E2E for the bare app runs as Debug by the stack's default: the bare E2E job passes no `ios-configuration`, no `environment-variables`, `dev-client: false`.

## Review Focus

1. Self smoke on its weekly schedule has no `inputs` context: the bare jobs must still run (Task 7 asserts the expressions branch on `github.event_name`).
2. The mock API unreachable or answering an error: the app shows `Mock API unavailable`, never a red error screen that blocks Maestro (Task 3).
3. A deep link arriving while the app is already open, not only at cold start (Task 3).
4. `WORKFLOWS_MOCK_API_PORT` present but empty, as `app-launch.sh` leaves it when the mock API is off: the app falls back to port 8082 (Task 3).
5. The mock API's port already taken: the script exits non-zero naming the port, not with a stack trace (Task 4).

---

## Part 1: the app repository

### Task 1: Generate the bare app and prove it builds

**Files:**
- Create: `/Users/jonas/Dev/blink/react-native-mobile-template-bare/` (CLI output: `ios/`, `android/`, `App.tsx`, `index.js`, `package.json`, ...)
- Create: `.mise.toml` (the `[tools]` of `test/fixtures/consumer-bare/.mise.toml`, versions as `packages/app-tooling/versions.json` pins them)
- Create: `README.md`

**Interfaces:**
- Produces: an app whose iOS scheme is `RNMobileTemplateBare`, bundle identifier and Android `applicationId` `com.example.rnmtbare`, URL scheme `rnmtbare` registered in `Info.plist` and `AndroidManifest.xml`.

- [ ] **Step 1:** Pick the React Native version per Global Constraints; run `npx @react-native-community/cli@latest init RNMobileTemplateBare --version <it> --package-name com.example.rnmtbare --pm pnpm --skip-git-init --directory /Users/jonas/Dev/blink/react-native-mobile-template-bare`.
- [ ] **Step 2:** Set the display name, and register the `rnmtbare` URL scheme (iOS `CFBundleURLTypes`; Android an intent filter on the main activity for `rnmtbare://`).
- [ ] **Step 3:** Write `README.md`: what it is (Self smoke's bare React Native test target for shared-workflows), that it is not a starting point (new apps start from `react-native-mobile-template`), how to run it and its flows locally.
- [ ] **Step 4:** Verify both platforms build in Debug: `xcodebuild -workspace ios/RNMobileTemplateBare.xcworkspace -scheme RNMobileTemplateBare -configuration Debug -sdk iphonesimulator build` after `pod install`, and `./gradlew assembleDebug` in `android/`. Expected: `** BUILD SUCCEEDED **` and `BUILD SUCCESSFUL`.
- [ ] **Step 5:** `git init -b main`, commit everything including `ios/` and `android/` (`chore: generate the bare React Native app`).

### Task 2: Adopt the shared tooling

**Files:**
- Modify: `package.json`, `.github/workflows/` (created by `sync-tooling`), `app-tooling.json`, the native files `sync-tooling` raises
- Create: `.github/dependabot.yml`

**Interfaces:**
- Consumes: Task 1's app.
- Produces: package scripts the contract requires (`test`, `test:coverage`, `test:scripts`, `test:e2e:ios`, `test:e2e:android`, `check:*`), the CI callers, and `@blinkbitcoin/app-tooling` pinned to the same commit the callers call.

- [ ] **Step 1:** Note #260's head commit (`git -C /Users/jonas/Dev/blink/shared-workflows-init-app rev-parse HEAD`); run `pnpm dlx --package="github:blinkbitcoin/shared-workflows#<that commit>&path:/packages/app-tooling" sync-tooling --native-stack bare --ref <that commit>`.
- [ ] **Step 2:** Run `pnpm exec check-contract --native-stack bare` and fix every finding until it prints no finding. Each fix that the adoption doc (`docs/adopting-an-existing-repo.md` in this repository) did not tell a bare app about goes on a list for Task 7.
- [ ] **Step 3:** Write `.github/dependabot.yml` for npm, Bundler, Gradle and GitHub Actions, weekly, with cooldowns `semver-patch-days: 1`, `semver-minor-days: 7`, `semver-major-days: 7`.
- [ ] **Step 4:** Run every `check:*` script and `pnpm test`; expected: each exits 0 (tests may be empty until Task 3; coverage thresholds are set in Task 3).
- [ ] **Step 5:** Commit (`chore: adopt the shared tooling`).

### Task 3: The app's screens, at 100% with sibling tests

**Files:**
- Create: `src/App.tsx`, `src/App.test.tsx`
- Create: `src/apiUrl.ts`, `src/apiUrl.test.ts`
- Create: `src/useGreeting.ts`, `src/useGreeting.test.tsx`
- Create: `src/deepLink.ts`, `src/deepLink.test.ts`
- Modify: `index.js` (registers `src/App`), `jest.config.js` (coverage from `src/**`, 100% thresholds, the silent-console guard), remove the generated root `App.tsx` and `__tests__/`

**Interfaces:**
- Produces: `apiUrl(): string`; `screenFor(url: string | null): 'home' | 'details' | null`; `useGreeting(url: string): { status: 'loading' | 'ok' | 'error'; message?: string }`; `App` with `testID`s `home-screen`, `details-screen`, `build-kind`, `open-details`, `back-home`, `greeting`.

- [ ] **Step 1: Write the failing tests**, with these assertions:
  - `apiUrl`: `Settings.get` returns `'9182'` on iOS → `'http://localhost:9182'`; returns `''` → `'http://localhost:8082'`; returns `undefined` → `'http://localhost:8082'`; on Android → `'http://localhost:8082'` without reading `Settings`.
  - `screenFor`: `'rnmtbare://details'` → `'details'`; `'rnmtbare://'` → `'home'`; `'rnmtbare://unknown'` → `null`; `null` → `null`.
  - `useGreeting`: a fetch answering `{"message":"Hello from the mock API"}` → `{status:'ok', message:'Hello from the mock API'}`; a fetch rejecting → `{status:'error'}`; an HTTP 500 → `{status:'error'}`; it calls `<url>/greeting`.
  - `App`: shows `home-screen` and `build-kind` reading `Development build` (`__DEV__` true in Jest); pressing `open-details` shows `details-screen`; `back-home` returns; an initial URL `rnmtbare://details` opens `details-screen`; a `Linking` `url` event `rnmtbare://details` while on Home opens it; an unknown link leaves `home-screen`; the greeting shows `Hello from the mock API`, and `Mock API unavailable` when the fetch fails; no `console.error` or `console.warn` during any test.
- [ ] **Step 2:** Run `pnpm test`; expected: FAIL, the modules do not exist.
- [ ] **Step 3:** Implement the four modules with the signatures above. Screens switch with React state; deep links through `Linking.getInitialURL` and `Linking.addEventListener('url', ...)`, removed on unmount. `build-kind` reads `Development build` when `__DEV__`, otherwise `Release build`.
- [ ] **Step 4:** Run `pnpm test:coverage` and `pnpm exec check-test-siblings`; expected: all pass, 100% on all four measures, no file without its sibling.
- [ ] **Step 5:** Commit (`feat: home, details, deep link and the mock API greeting`).

### Task 4: The mock API script

**Files:**
- Create: `scripts/mock-api.mjs`, `scripts/mock-api.test.mjs`
- Modify: `package.json` (`"dev:api": "node scripts/mock-api.mjs"`; `test:scripts` runs `node --test` with 100% coverage over `scripts/`)

**Interfaces:**
- Produces: `export async function main(argv: string[], io: { env, stdout, stderr }): Promise<number>`, which serves until closed and resolves with the exit code; `export function createServer(): http.Server`.

- [ ] **Step 1: Write the failing tests:** `GET /greeting` → 200, `content-type: application/json`, body `{"message":"Hello from the mock API"}`; any other path → 404; `main` listens on `io.env.WORKFLOWS_MOCK_API_PORT` and logs `mock API listening on <port>`; no variable → 8082 (assert by injecting a port finder, never binding 8082 in a test); the port taken → resolves 1 with stderr `mock API: port <port> is in use`; one subprocess run of the file proves the `import.meta.main` guard.
- [ ] **Step 2:** Run `pnpm test:scripts`; expected: FAIL.
- [ ] **Step 3:** Implement with `node:http` only.
- [ ] **Step 4:** Run `pnpm test:scripts`; expected: PASS at 100% lines, branches and functions.
- [ ] **Step 5:** Commit (`feat: a mock API for the E2E suite`).

### Task 5: Maestro flows, run locally on both platforms

**Files:**
- Create: `.maestro/config.yaml` (tag `smoke`, `executionOrder.flowsOrder`: `00-launch`, `details`, `deep-link`, `mock-api`)
- Create: `.maestro/flows/00-launch.yaml`, `details.yaml`, `deep-link.yaml`, `mock-api.yaml`

**Interfaces:**
- Consumes: Task 3's `testID`s and texts, Task 4's `dev:api`.

- [ ] **Step 1:** Write the flows: `00-launch` launches with `arguments: { WORKFLOWS_MOCK_API_PORT: ${WORKFLOWS_MOCK_API_PORT} }` (the guide's form) and asserts `home-screen` and `Development build`; `details` taps `open-details`, asserts `details-screen`, taps `back-home`; `deep-link` opens `rnmtbare://details` and asserts `details-screen`; `mock-api` asserts `Hello from the mock API`.
- [ ] **Step 2:** Run locally, with Metro (`pnpm start`) and `pnpm dev:api` up, on an iOS simulator and an Android emulator: `pnpm test:e2e:ios` and `pnpm test:e2e:android`. Expected: `4/4 Flows Passed` on each.
- [ ] **Step 3:** Commit (`test: the E2E smoke flows`).

### Task 6: Publish the repository and get its CI green

**Files:**
- Modify: `.github/workflows/ci.yml` (the E2E job gets `mock-api-command: pnpm dev:api`; keep the rest as `sync-tooling` wrote it and as `test/fixtures/consumer-bare/.github/workflows/ci.yml` shapes it)

- [ ] **Step 1:** `gh repo create <organisation>/react-native-mobile-template-bare --public --source /Users/jonas/Dev/blink/react-native-mobile-template-bare --push --description "Self smoke's bare React Native test app for shared-workflows"`.
- [ ] **Step 2:** Watch CI on `main`: Checks (Contract included), Unit and E2E Android. Fix and push until all pass; iOS is not run here (it needs the `E2E_IOS` variable or the `e2e:ios` label).
- [ ] **Step 3:** Record the run's URL for the PR in Task 7.

## Part 2: this repository

### Task 7: Self smoke runs the bare app

**Files:**
- Modify: `.github/workflows/self-smoke.yml`
- Modify: `test/self-workflows.bats`
- Modify: `docs/consumer-guide.md` (Self smoke section), `docs/decisions/0029-ios-e2e-configuration-by-stack.md` ("What is run for real"), `docs/adopting-an-existing-repo.md` (Task 2's list), and every other place `git grep -n "Self smoke"` shows describing what it runs (README, AGENTS testing map)

**Interfaces:**
- Produces: dispatch inputs `bare` (boolean, default `true`), `bare-repository` (string, default `''`), `bare-ref` (string, default `''`); jobs `checks-bare` (`Checks (bare)`), `unit-bare` (`Unit (bare)`), `e2e-bare` (`E2E (bare)`).

- [ ] **Step 1: Write the failing bats tests** in `test/self-workflows.bats`:
  - each bare job's `repository` is `${{ inputs.bare-repository || format('{0}/react-native-mobile-template-bare', github.repository_owner) }}` and `ref` is `${{ inputs.bare-ref || 'main' }}`;
  - each bare job's `if` contains `github.event_name != 'workflow_dispatch' || inputs.bare` (the schedule runs them), and `unit-bare` and `e2e-bare` also honour `contract-only` as `unit` and `e2e` do;
  - `e2e-bare` passes `native-stack: bare`, `dev-client: false`, `mock-api-command: pnpm dev:api`, the same `ios` and `android` expressions as `e2e`, and no `ios-configuration` and no `environment-variables`;
  - no new string contains an organisation name (`grep -c blinkbitcoin` over the three jobs is 0).
- [ ] **Step 2:** Run `bash -c 'mise exec -- bats test/self-workflows.bats'`; expected: the new tests FAIL.
- [ ] **Step 3:** Add the inputs and jobs, with comments in the file's style saying why each value is what it is.
- [ ] **Step 4:** Update the docs listed above.
- [ ] **Step 5:** Run `bash -c 'mise exec -- bats -j 8 test/self-workflows.bats test/workflow-shape.bats test/docs-facts.bats test/docs-contract.bats test/consumer-contract.bats'`, `mise exec -- actionlint .github/workflows/self-smoke.yml`, `rtk proxy mise exec -- make check-ci`, `mise exec -- typos docs .github test/self-workflows.bats`. Expected: all pass, no findings.
- [ ] **Step 6:** Commit by path (`feat(self): Self smoke runs a bare React Native app too`). Ask the user before pushing `feat/bare-test-app` and opening its PR (base `feat/app-tooling-init-app`).

### Task 8: One real run

- [ ] **Step 1:** Ask the user, then dispatch: `gh workflow run self-smoke.yml -R blinkbitcoin/shared-workflows --ref feat/bare-test-app -f ios=true -f android=true -f repository=blinkbitcoin/react-native-mobile-template -f ref=feat/adopt-app-tooling-next`.
- [ ] **Step 2:** Watch it with a Monitor. Expected: `Checks (bare)`, `Unit (bare)`, `E2E (bare) / iOS` (log shows `iOS E2E configuration: Debug (a bare app`) and `E2E (bare) / Android` pass, each with `4/4 Flows Passed`.
- [ ] **Step 3:** Put the run's result in the PR description, with the tests that cover the change and the docs updated.
