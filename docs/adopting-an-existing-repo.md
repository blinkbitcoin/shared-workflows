# Adopting these workflows into an existing app

Every other page here is written for a repository generated from
[`react-native-mobile-template`](https://github.com/blinkbitcoin/react-native-mobile-template),
which arrives satisfying the contract already. This one is for the other case:
an app that exists, was never generated from that template, and would like some
of these workflows anyway.

It is a supported case. A repository is allowed to use part of this family —
`check.yml` and `test-unit.yml` with nothing else is a perfectly good adoption, and
nothing here will tell you that you are missing Maestro flows for an E2E
workflow you never called.

## Start with the report, not this page

The checker ships in `@blinkbitcoin/app-tooling`, which is not on the public
npm registry: the family installs it as a git dependency at the same commit its
workflow calls pin (the consumer guide's
[One commit everywhere](consumer-guide.md#one-commit-everywhere)). So the first
step is the package. Add it to `devDependencies` at the commit you pin, then
install (pnpm; npm cannot install a package from a folder of a repository):

```json
"@blinkbitcoin/app-tooling": "github:blinkbitcoin/shared-workflows#<sha>&path:/packages/app-tooling"
```

```sh
pnpm install
pnpm exec check-contract --skeleton
```

Or let [`sync-tooling`](consumer-guide.md#sync-tooling) add the package, with
the scripts, configuration and callers it brings, in one command: the README's
[Start here](../README.md#start-here).

`check-contract --skeleton` prints what *your* repository is missing, with a
fix per finding, and the `package.json` fragment and caller toggles that would clear it. The table below
is the same information in the abstract; the command is the same information
about you. `check.yml` runs it as its first job, so this is also what CI will
say.

Before you have written a caller it has nothing to infer from, so name the
workflows you intend to use:

```sh
pnpm exec check-contract --profile checks,unit
```

To look before installing anything, `pnpm dlx` runs the same program once:

```sh
pnpm dlx --package="github:blinkbitcoin/shared-workflows#v0&path:/packages/app-tooling" check-contract --skeleton
```

Two more programs of the package keep it right afterwards. When the `uses:`
pins move (Dependabot moves them, and cannot move the package),
`pnpm exec fix-tooling-pin` moves the package to the same commit and relocks;
until it runs, the contract check blocks. It then runs `sync-tooling`, which
applies what it can and lists the steps that are yours to make. It exits 0
once it has applied the sync, even with those steps left, 1 on a failure, and
2 on a bad argument; `sync-tooling --check`, `doctor` and the pull request's
Contract job are what fail until the steps are made. The
consumer guide's "The steps it leaves to you" and "Trust exclusions" show each,
before and after. `pnpm exec doctor` checks that your
machine has the toolchain the app needs and that the app is in sync with the
tooling at the commit it pins, and prints the fix for each thing that is off.

## The two ways to satisfy a gate

Every default-on gate has a script name attached to it, and you have a choice
for each one:

- **Ship the script.** `"check:types": "node node_modules/@typescript/native/bin/tsc --noEmit"`
  (the TypeScript 7 alias `sync-tooling` pins) in your `package.json`, and the
  gate runs it.
- **Turn the gate off** in your caller: `types: false`.

Neither is more correct. A repository that does not type-check should turn the
gate off rather than add a script that lies. What you should not do is leave a
default-on gate pointing at a script you do not have, because that is a red
check that never goes green.

Two of the names are house inventions rather than conventions — `check:docs`
and `check:licenses` — and they are the two most likely to surprise you, because
nothing else in the JavaScript world calls them that.

Seven have no fallback at all and fail rather than degrade: those two plus
`check:types`, `check:lint`, `check:format`, `check:unused` and `check:spell`. The table below marks
each one.

## Start from the smallest working consumer

[`test/fixtures/consumer-min/`](../test/fixtures/consumer-min) is the smallest
repository that satisfies this contract: a `package.json` whose every contract
script is a no-op, an eleven-line `.mise.toml`, an `app.config.ts`, the seven
[`.workflows/` ignore entries](consumer-guide.md#workflows-ignore-list-for-consumers),
and the caller workflows from the consumer guide. It exists so the contract can be
tested without a real app, which makes it exactly the right thing to copy from
when you are wiring one up — replace each no-op with what your repository
actually does, and delete the callers you do not want.

## What each workflow needs

The definitive version of this table is
[`packages/app-tooling/contract.json`](../packages/app-tooling/contract.json), and
the block below is generated from it — the checker, this page and
[the consumer guide](consumer-guide.md) cannot disagree about what the contract
is.

"Optional — a fallback runs" means shared-workflows has its own implementation
and will use it. The gate still runs; it is just not the one you defined. That
is a warning in the report, not a failure. See
[Script contract](consumer-guide.md#script-contract) for why that seam exists.

<!-- contract-table:start -->

### If you call `check.yml`

| What | You need | Why |
| --- | --- | --- |
| `node` and `pnpm` in your mise config | required | the setup action, in every job of every workflow |
| `ruby` in your mise config | only if you set `release: true` | check.yml (release), and every fastlane lane workflow |
| `package.json` | required | every script gate, through scripts/checks/run-script.sh |
| `pnpm-lock.yaml` | required | the setup action (pnpm install --frozen-lockfile), and scripts/ci/native-hash.sh |
| `pnpm-workspace.yaml` | required | pnpm 12 install policy (allowBuilds for lefthook and @parcel/watcher, and supply-chain settings) |
| `commitlint.config.mjs`, `commitlint.config.js`, `commitlint.config.cjs`, `commitlint.config.ts`, `commitlint.config.mts` or `commitlint.config.cts` | required, or pass `commits: false` | check.yml (commits) and pr-title.yml, through scripts/checks/commits.sh |
| `lefthook.yml`, `.lefthook.yml`, `lefthook.yaml` or `.lefthook.yaml` | required | local pre-commit, commit-msg, and post-merge git hooks installed via `lefthook install` |
| `check:types` | required, or pass `types: false` | check.yml (types) |
| `check:lint` | required, or pass `lint: false` | check.yml (lint) |
| `check:format` | required, or pass `format: false` | check.yml (format) |
| `check:unused` | required, or pass `unused: false` | check.yml (unused) |
| `check:spell` | required, or pass `spell: false` | check.yml (spell) |
| `check:docs` | required, or pass `docs: false` | check.yml (docs) |
| `check:licenses` | required, or pass `licenses: false` | check.yml (licenses) |
| `check:expo-health` | optional — a fallback runs (Expo apps only) | check.yml (expo-health) |
| `check:audit` | optional — a fallback runs | check.yml (audit) |
| `check:ci` | optional — a fallback runs | check.yml (ci) |
| `check:secrets` | optional — a fallback runs | check.yml (secrets) |
| `check:generated` | optional — a fallback runs | check.yml (generated) |
| `check:prebuild` | only if you set `prebuild: true` | check.yml (prebuild) |
| `test:app` | only if you set `app-suites: true` | check.yml (app-suites) |
| `check:release` | only if you set `release: true` | check.yml (release) |
| `@commitlint/cli` | optional — a fallback runs | check.yml (commits), pr-title.yml |
| `package.json` | required | the shared presets and checks, which are written and tested against these versions |
| a reason in `app-tooling.json` for each prerelease in `dependencies` or `optionalDependencies` | required | check-dependency-age.yml, which fails the same prereleases weekly; this row fails one on the pull request that adds it, or on the pin bump that brings in the rule |
| `Gemfile` | only if you set `release: true` | check.yml (release) via bundler-cache, and scripts/release/fastlane.sh |
| every gate CI runs, reachable from `make ci` | required | check.yml and test-unit.yml, against your Makefile |
| every gate `make ci` runs, run by CI | required | your Makefile, against check.yml and test-unit.yml |
| no `eslint.config.js`, `eslint.config.mjs`, `eslint.config.cjs`, `eslint.config.ts`, `eslint.config.mts`, `eslint.config.cts`, `.eslintrc.js`, `.eslintrc.cjs`, `.eslintrc.yaml`, `.eslintrc.yml`, `.eslintrc.json` or `.eslintrc` | required | the lint rules @blinkbitcoin/app-tooling ships as the oxlint and Biome presets, which replace ESLint (docs/decisions/0026); an ESLint configuration is run by nothing and its rules check nothing |
| no `.prettierrc`, `.prettierrc.json`, `.prettierrc.yml`, `.prettierrc.yaml`, `.prettierrc.json5`, `.prettierrc.js`, `.prettierrc.ts`, `.prettierrc.mjs`, `.prettierrc.mts`, `.prettierrc.cjs`, `.prettierrc.cts`, `.prettierrc.toml`, `prettier.config.js`, `prettier.config.ts`, `prettier.config.mjs`, `prettier.config.mts`, `prettier.config.cjs` or `prettier.config.cts` | required | the formatting @blinkbitcoin/app-tooling ships as the Biome preset, which replaces Prettier; a Prettier configuration is checked by nothing, and an editor that finds it formats with Prettier, against Biome |
| no `scripts/setup`, `scripts/doctor.mjs` or `scripts/doctor.test.mjs` | required | the machine setup (setup/*.sh) and the doctor (dist/bin/doctor.mjs, doctor.requirements.json) @blinkbitcoin/app-tooling ships; a copy in your repository is compared with them by nothing and drifts |
| `expo-build-properties` | required (Expo apps only) | build-ios.yml, build-android.yml and test-e2e.yml, through the expo/platform-versions preset an app.config applies |
| `biome.json` | optional — a fallback runs | your own lint gate, which walks the whole tree |
| `oxlint.config.mts` | optional — a fallback runs | your own lint gate, which walks the whole tree |
| `tsconfig.json` | optional — a fallback runs | your own type check gate |
| `knip.json` | optional — a fallback runs | your own unused-code gate |
| `typos.toml` | optional — a fallback runs | your own spell gate |
| `.gitignore` | optional — a fallback runs | your own working tree |
| no `scripts/check-coverage-empty.mjs`, `scripts/check-coverage-empty.test.mjs` or `scripts/fixtures/coverage-summary.json` | required | the check-coverage-empty program @blinkbitcoin/app-tooling ships; a copy in your repository is compared with it by nothing and drifts |
| no `scripts/check-diagrams.mjs` or `scripts/check-diagrams.test.mjs` | required | the check-diagrams program @blinkbitcoin/app-tooling ships; a copy in your repository is compared with it by nothing and drifts |
| no `scripts/check-docs-tables.mjs` or `scripts/check-docs-tables.test.mjs` | required | the check-docs-tables program @blinkbitcoin/app-tooling ships; a copy in your repository is compared with it by nothing and drifts |
| no `scripts/make-target-names.test.mjs` | required | the check-make-target-names program @blinkbitcoin/app-tooling ships; a copy in your repository is compared with it by nothing and drifts |
| no `scripts/shell-locale.test.mjs` | required | the check-shell-locale program @blinkbitcoin/app-tooling ships; a copy in your repository is compared with it by nothing and drifts |
| no `scripts/workflow-names.test.mjs` | required | the check-workflow-names program @blinkbitcoin/app-tooling ships; a copy in your repository is compared with it by nothing and drifts |
| no `scripts/release/resolve-version.sh` or `scripts/release/resolve-version.test.mjs` | required | release/resolve-version.sh, which @blinkbitcoin/app-tooling ships and build-prepare.yml runs; a copy in your repository is compared with it by nothing and drifts |
| one shared-workflows commit for every call, package and lockfile entry | required | every call and every package of this family, read at one commit: a pin bump that moves the workflows and not the packages runs CI on one commit and a laptop on another |
| `macos-runner` left out, or set to the pinned Xcode's hosted image or a self-hosted label | required | the iOS jobs of build-ios.yml, test-e2e.yml and the release pipelines, through scripts/native/select-xcode.sh, which stops a job on a runner without /Applications/Xcode_27.2.app |
| a `permissions:` on every job that calls a shared workflow, granting what that workflow needs | required | every reusable workflow a job calls: GitHub refuses a run whose caller grants less than the called jobs declare before any job starts, and a step that needs more than the token holds stops with a 403 |
| no `scripts/tooling-pin.mjs` or `scripts/tooling-pin.test.mjs` | required | the fix-tooling-pin program @blinkbitcoin/app-tooling ships; a copy in your repository is compared with it by nothing and drifts |
| no `scripts/lib/workflow-calls.mjs`, `scripts/lib/workflow-calls.test.mjs` or `scripts/workflow-contract.test.mjs` | required | check-contract, which @blinkbitcoin/app-tooling ships: its one-pin row holds the pins and its call rows hold every call to its workflow's interface |
| no `scripts/check-lockfile.sh` or `scripts/check-lockfile.test.mjs` | required | the check-lockfile program @blinkbitcoin/app-tooling ships; a copy in your repository is compared with it by nothing and drifts |
| no `scripts/release/build-info.sh`, `scripts/release/build-info.test.mjs` or `scripts/release/shared-copies.test.mjs` | required | release/build-info.sh, which @blinkbitcoin/app-tooling ships and build-prepare.yml runs; a copy in your repository is compared with it by nothing and drifts |
| no `scripts/check-i18n.sh` or `scripts/check-codegen.sh` | required | checks/generated.sh, which @blinkbitcoin/app-tooling ships and check.yml runs; a copy in your repository is compared with it by nothing and drifts |
| no `scripts/shellcheck.sh` | required | ci/check-ci.sh, which @blinkbitcoin/app-tooling ships and check.yml runs: actionlint, zizmor and shellcheck at the pinned versions |
| no `scripts/release/notes.mjs`, `scripts/release/notes.test.mjs`, `scripts/release/llm/index.mjs`, `scripts/release/llm/index.test.mjs`, `scripts/release/fixtures/release-body.md`, `scripts/release/fixtures/release-pr-body.md`, `scripts/release/fixtures/anthropic-response.json`, `scripts/release/fixtures/anthropic-invalid-response.json` or `scripts/release/fixtures/openai-response.json` | required | the gen-store-notes program @blinkbitcoin/app-tooling ships, which build-prepare.yml and pr-store-notes.yml run through scripts/release/gen-store-notes.sh; a copy in your repository is not run, and drifts |
| no `scripts/lib/llm/index.mjs`, `scripts/lib/llm/index.test.mjs`, `scripts/lib/llm/anthropic.mjs`, `scripts/lib/llm/anthropic.test.mjs`, `scripts/lib/llm/openai.mjs`, `scripts/lib/llm/openai.test.mjs`, `scripts/lib/llm/request.mjs` or `scripts/lib/llm/request.test.mjs` | required | the provider-portable LLM adapters @blinkbitcoin/app-tooling ships (@blinkbitcoin/app-tooling/llm and /llm-request), which its gen-store-notes program uses; a copy in your repository is compared with them by nothing and drifts |
| no `scripts/test-siblings.test.mjs` | required | the check-test-siblings program @blinkbitcoin/app-tooling ships; a copy in your repository is compared with it by nothing and drifts |
| no `scripts/worktree-ignores.test.mjs` | required | the check-ignored-directories program @blinkbitcoin/app-tooling ships; a copy in your repository is compared with it by nothing and drifts |
| no `scripts/check-docs.sh`, `scripts/check-docs.test.mjs`, `scripts/manifest-structural.mjs` or `scripts/manifest-structural.test.mjs` | required | the check-docs program @blinkbitcoin/app-tooling ships, which runs check-make-target-names, check-docs-tables and check-diagrams after its own two checks; a copy in your repository is compared with it by nothing and drifts |
| no `scripts/check-licenses.mjs` or `scripts/check-licenses.test.mjs` | required | the check-licenses program @blinkbitcoin/app-tooling ships, with the organisation's license allowlist; a copy in your repository is compared with it by nothing and drifts |
| no `scripts/codeql-local.sh`, `scripts/codeql-local.test.mjs`, `scripts/codeql-findings.mjs` or `scripts/codeql-findings.test.mjs` | required | the check-code-scanning program @blinkbitcoin/app-tooling ships, which reads the same configuration file check-code-scanning.yml does; a copy in your repository is compared with it by nothing and drifts |
| no `scripts/check-skills.sh` | required | the check-skills program @blinkbitcoin/app-tooling ships, which runs every .claude/skills/*/tests/run.sh; a copy in your repository is compared with it by nothing and drifts |
| no `scripts/release/fingerprint.test.mjs` | required | test-app's fingerprint suite, which @blinkbitcoin/app-tooling ships and checks both platforms; a copy in your repository is compared with it by nothing and drifts |
| no `scripts/release/store-notes.test.mjs` | required | shared-workflows' own test of the store-notes chain, and test-app's store-notes suite for the app's prompt and locales; a copy in your repository is compared with them by nothing and drifts |
| no `scripts/hooks/install-if-lockfile-changed.sh` or `scripts/hooks/install-if-lockfile-changed.test.mjs` | required | hooks/install-if-lockfile-changed.sh, which @blinkbitcoin/app-tooling ships; a copy in your repository is compared with it by nothing and drifts |
| no `scripts/check-deps.sh` or `scripts/check-deps.test.mjs` | required | checks/expo-health.sh, which @blinkbitcoin/app-tooling ships and check.yml runs when you have no check:expo-health: advisory SDK drift, then expo-doctor; a copy in your repository is compared with it by nothing and drifts |

### If you call `test-unit.yml`

| What | You need | Why |
| --- | --- | --- |
| `test:coverage` | required, or pass `coverage: false` | test-unit.yml (coverage-script) |
| `test:scripts` | required, or pass `scripts-script: ''` | test-unit.yml (scripts-script) |
| `jest.config.ts` | optional — a fallback runs | test-unit.yml, which runs your test script over the whole tree |

### If you call `test-e2e.yml`

| What | You need | Why |
| --- | --- | --- |
| `app.config.ts`, `app.config.js`, `app.config.cjs` or `app.json` | required (Expo apps only) | test-e2e.yml and every build workflow, through scripts/lib/expo-config.sh |
| `.maestro` | required | test-e2e.yml (flows) |
| `ios`, committed to git | only if you set `ios: true` (bare React Native apps only) | test-e2e.yml's iOS build, on the bare stack |
| `android`, committed to git | required, or pass `android: false` (bare React Native apps only) | test-e2e.yml's Android build, on the bare stack |
| `test-e2e.yml:e2e-setup-script` and `test-e2e.yml:e2e-teardown-script` | required | test-e2e.yml, through scripts/e2e/run-hook.sh |
| no `scripts/e2e/maestro-ios.sh` or `scripts/e2e/maestro-android.sh` | required | the Maestro suite runners test-e2e.yml runs (scripts/e2e/ios-maestro.sh and android-maestro.sh, with app-launch.sh and ios-simulator.sh) and @blinkbitcoin/app-tooling ships under e2e/; a local copy launches and runs the flows its own way and drifts from what CI runs |

### If you call `test-stories.yml`

| What | You need | Why |
| --- | --- | --- |
| `@blinkbitcoin/story-contract` | required | test-stories.yml, through scripts/e2e/run-stories.sh |
| `test-stories.yml:config`, `test-stories.yml:setup-script`, `test-stories.yml:teardown-script` and `test-stories.yml:services-script` | required | test-stories.yml, through scripts/e2e/run-stories.sh and scripts/e2e/run-hook.sh |

### If you call `build-web.yml`

| What | You need | Why |
| --- | --- | --- |
| `build:web` | required | build-web.yml (build-script) |
| `test:e2e:web` | required, or pass `e2e: false` | build-web.yml (e2e) |
| `@playwright/test` | required, or pass `e2e: false` | build-web.yml, through scripts/web/playwright-version.sh |
| no `scripts/e2e/serve-dist.mjs` or `scripts/e2e/serve-dist.test.mjs` | required | the serve-dist program @blinkbitcoin/app-tooling ships, the preview server the expo/playwright preset starts; a copy in your repository is compared with it by nothing and drifts |

### If you call `publish-badges.yml`

| What | You need | Why |
| --- | --- | --- |
| no `scripts/badges/badge.mjs`, `scripts/badges/badge.test.mjs`, `scripts/badges/coverage-badge.mjs`, `scripts/badges/coverage-badge.test.mjs`, `scripts/badges/render.mjs`, `scripts/badges/render.test.mjs`, `scripts/badges/security-badge.mjs`, `scripts/badges/security-badge.test.mjs`, `scripts/badges/status-badge.mjs` or `scripts/badges/status-badge.test.mjs` | required | the gen-badges program @blinkbitcoin/app-tooling ships and publish-badges.yml runs; a copy in your repository is compared with it by nothing and drifts |

### If you call `check-security.yml`

| What | You need | Why |
| --- | --- | --- |
| no `scripts/security` | required | the scanners, the settings resolver and the verdict check-security.yml runs from this family (scripts/security/, packages/app-tooling/src/lib/security-*.mts) and @blinkbitcoin/app-tooling ships as check-security; a copy in your repository is run by nothing and drifts |
| `security-settings.json` | optional — a fallback runs | the settings resolver (packages/app-tooling/src/lib/security-settings.mts) the Settings job and every runner read it with |

### If you call the release workflows

| What | You need | Why |
| --- | --- | --- |
| `fastlane/Fastfile` | required | build-ios.yml, build-android.yml, publish-store.yml |
| the `ios:build`, `ios:verify`, `android:build` and `android:verify` lanes | required | build-ios.yml, build-android.yml |
| lanes that read only these `APP_REVIEW_*` names: `APP_REVIEW_DEMO_PASSWORD`, `APP_REVIEW_DEMO_USER`, `APP_REVIEW_EMAIL`, `APP_REVIEW_FIRST_NAME`, `APP_REVIEW_LAST_NAME`, `APP_REVIEW_NOTES` and `APP_REVIEW_PHONE` | required | publish-store.yml, which passes exactly these as secrets |
| no `scripts/release/verify-ios.sh`, `scripts/release/verify-android.sh`, `scripts/release/lib/verify-common.sh` or `scripts/release/verify.test.mjs` | required | the release verifiers @blinkbitcoin/app-tooling ships as release/verify-ios.sh and release/verify-android.sh (with lib/verify-common.sh), which your verify lanes run; a copy in your repository is compared with them by nothing and drifts |
| `@expo/fingerprint` | required (Expo apps only) | build-prepare.yml and publish-ota.yml, through scripts/lib/release-env.sh |
| `ios`, committed to git | required (bare React Native apps only, when you call `build-ios.yml` or `publish-internal.yml`) | build-ios.yml, on the bare stack (and publish-internal.yml, which calls it) |
| `android`, committed to git | required (bare React Native apps only, when you call `build-android.yml` or `publish-internal.yml`) | build-android.yml, on the bare stack (and publish-internal.yml, which calls it) |
| `android/app/build.gradle` or `android/app/build.gradle.kts` mentioning `ANDROID_UPLOAD_STORE_FILE`, `ANDROID_UPLOAD_STORE_PASSWORD`, `ANDROID_UPLOAD_KEY_ALIAS` and `ANDROID_UPLOAD_KEY_PASSWORD` | required (bare React Native apps only, when you call `build-android.yml` or `publish-internal.yml`) | build-android.yml, on the bare stack (and publish-internal.yml, which calls it): the Android lane signs the release build by passing the upload key as these four Gradle properties, and passes none on an unsigned build |

<!-- contract-table:end -->

## Things that are not scripts

**The toolchain.** These workflows install node and pnpm with
[mise](https://mise.jdx.dev), from a `.mise.toml` in your repository. There is
no npm or yarn path, and no `.nvmrc` support: the lockfile is read directly,
before any install, to compute the native cache key. An app on npm, yarn or bun
is moved to pnpm by `sync-tooling`: `packageManager` set, `workspaces` into
`pnpm-workspace.yaml`, the unambiguous npm and yarn calls in its scripts made
pnpm's, and the lockfile converted with `pnpm import`, which keeps every
version npm or yarn resolved (bun's lockfile has no importer, so a bun app is
resolved afresh within its ranges). What needs a human, such as npm
`overrides`, is named in a note. The consumer guide's
[sync-tooling](consumer-guide.md#sync-tooling) has the details.

**The `.workflows/` checkout.** Every job checks this repository out into
`.workflows/` beside yours. Any tool of yours that walks the whole tree will
find it and lint, type-check or test files you do not own — a red Unit job over
our files is the usual first symptom. The
[ignore list](consumer-guide.md#workflows-ignore-list-for-consumers) is seven
entries; the report checks all seven, and skips the ones whose config file you
do not have.

**Expo or bare React Native.** The report judges your repository as one
native stack and says which on its first line: `expo` when `package.json` lists
`expo` and git tracks no `ios/`, `bare` otherwise, or whatever your callers'
`native-stack` input says
([Expo or bare React Native](consumer-guide.md#expo-or-bare-react-native)).
The rows above marked for one stack are skipped on the other. A bare app is
held to the `ios/` and `android/` it commits instead of an Expo config, skips
the `expo-health` gate, and is scanned by `check-security.yml` from those
projects and `react-native bundle`. `test-e2e.yml` and the release workflows
build either stack: see
[A bare React Native app](#a-bare-react-native-app).

## An app's own ESLint rules

oxlint and Biome replace ESLint in this family
([the decision](decisions/0026-oxlint-for-react-and-expo-rules.md)): the oxlint
preset carries the rules Expo's ESLint preset enabled that Biome has no rule
for, and Biome keeps the rest. `pnpm exec sync-tooling` deletes an
`eslint.config.*` or a legacy `.eslintrc*` (with any `.eslintignore` and
`package.json` `eslintConfig`) and drops `eslint`, `eslint-config-expo`, `globals` and the
other ESLint-only packages, rewrites each script that still runs `eslint` (the
shared command of its name, or the script without its `eslint` commands), and
the contract's `no-copy.eslint-configuration`
row fails while a configuration is there. `sync-tooling --check` names each of
them first, so move any rule of your own before you run it:

- **To oxlint**, when oxlint has the rule (most of ESLint's core rules, and the
  React, React Hooks, import, TypeScript and Expo plugins' ones). Pass it to the
  preset in `oxlint.config.mts`; the app's setting for a rule wins over the
  preset's, and an override is applied after the preset's TypeScript one:

  ```ts
  import { createOxlintConfig } from '@blinkbitcoin/app-tooling/presets/oxlint';
  import { defineConfig } from 'oxlint';

  export default defineConfig(
    createOxlintConfig({
      rules: { 'no-console': 'error' },
      overrides: [{ files: ['scripts/**'], rules: { 'no-console': 'off' } }],
    }),
  );
  ```

- **To Biome**, when it is a rule Biome has (formatting, most correctness and
  style rules, restricted imports): set it under `linter.rules` in
  `biome.json`, beside the shared preset it extends.

A rule neither has is dropped with ESLint; `npx @oxlint/migrate` lists what it
cannot carry. `globals`, `typescript-eslint` and `@typescript-eslint/*` stay in
`package.json` while a file other than the ESLint configuration imports them,
and `sync-tooling` names that file.

## An app's own Prettier options

Biome formats in this family: `check:format` is `biome format .`, and the
shared `biome.json` preset holds the formatting. React Native's own template
ships Prettier (`.prettierrc.js` and `prettier`), and an editor that finds a
Prettier configuration formats with Prettier, against Biome. So
`pnpm exec sync-tooling` deletes a `.prettierrc*` or `prettier.config.*` (with
any `.prettierignore` and `package.json` `prettier` key), drops `prettier`, its
plugins and shareable configurations, rewrites each script that still runs
`prettier` as it does one that runs `eslint`, and the contract's
`no-copy.prettier-configuration` row fails while a configuration is there.
`sync-tooling --check` names each of them first. Most apps need none of their
Prettier options, since the preset is the family's formatting; to keep one,
set it in `biome.json` beside the preset it extends (`formatter.lineWidth` for
`printWidth`, `javascript.formatter.quoteStyle` for `singleQuote`), and add
the paths `.prettierignore` lists to `formatter.includes` as `!` patterns.
`pnpm exec biome migrate --write prettier` translates both, but it writes
Prettier's default for every option too, each overriding the shared preset:
keep only the lines you mean. `prettier` stays in `package.json` while a file
other than the Prettier configuration imports it, and `sync-tooling` names that
file.

## A bare React Native app

A React Native app that is not an Expo app — `ios/` and `android/` committed,
no `expo` dependency, `react-native start` for Metro, no dev client — can call
every workflow here, `test-e2e.yml` and the release workflows included. What it
needs:

- **pnpm and mise.** The same as an Expo app: a `.mise.toml` pinning node and
  pnpm (and Ruby, Java for Android), and a `pnpm-lock.yaml` at the root. The
  workflows read the lockfile before any install.
- **Its native projects committed.** `ios/` with a single `*.xcworkspace` and
  `android/` with `android/app/build.gradle` (or `.kts`). Nothing is generated:
  the prebuild step only checks they are there and tracked, and fails with the
  fix when they are not. Keep `ios/Pods/` and the build directories ignored.
- **Literal identifiers, or the inputs.** The bundle identifier comes from
  `xcodebuild -showBuildSettings` (or the `project.pbxproj`), the application id
  from `applicationId` in `build.gradle` (with the debug build type's
  `applicationIdSuffix` for the E2E build, which is a debug one), the URL scheme
  from `Info.plist` or the manifest. Where a workflow takes `ios-bundle-id`,
  `android-package` or `ios-scheme`, `test-e2e.yml` included, those win.
- **`native-stack: bare`** on the native callers. Detection gets it right
  without (no `expo` dependency), but naming it keeps the app on the bare path
  if it later adds an Expo module.
- **`dev-client: false`** on `test-e2e.yml`: there is no dev-client launcher,
  so the app is launched plainly and loads `index.bundle` from Metro.
- **A `fastlane/` at the root**, or the `fastlane-directory` input pointing at
  one deeper in the repository (it must be named `fastlane`).

`sync-tooling` does not yet write these for a bare app, so add them by hand
(`react-native-mobile-template-bare`, the bare app Self smoke runs, has each):

- **React Native's own packages hoisted.** Its Gradle build includes
  `@react-native/gradle-plugin` straight from `node_modules`, which pnpm's
  layout does not expose: `publicHoistPattern: ['@react-native/*']` in
  `pnpm-workspace.yaml` (pnpm 10 and later read settings there, not `.npmrc`).
  Not `nodeLinker: hoisted`, under which `pnpm licenses` reports every package
  as unknown.
- **The supply-chain guards the policy scan requires**, in the same file:
  `minimumReleaseAge: 1440`, `strictDepBuilds: true` and
  `trustPolicy: no-downgrade`, with `allowBuilds` naming each dependency whose
  install script may run.
- **The scanners `ci-security.yml` runs**, pinned in `.mise.toml`
  (`osv-scanner`, `semgrep`, `"pypi:mobsfscan"`): a missing one fails its job
  rather than skipping. `/.security`, where `make check-security` writes, goes
  in `.gitignore`.
- **Jest and Metro kept out of the checkouts.** There is no bare preset yet:
  `testPathIgnorePatterns`, `modulePathIgnorePatterns` and
  `coveragePathIgnorePatterns` in `jest.config.js`, and `resolver.blockList` in
  `metro.config.js`, each name `.workflows/` and `.claude/worktrees/` under the
  root (`check-ignored-directories` says which are missing), and
  `transformIgnorePatterns` lets Babel into `node_modules/.pnpm`.
- **The scanners' known false positives, with their reasons.** gitleaks reads
  `ios/Podfile.lock`'s CocoaPods checksums as keys (a `.gitleaks.toml` that
  extends the default rules and allows that path), and mobsfscan's task
  hijacking rules assume API 26 when the manifest has no `<uses-sdk>`, which a
  Gradle project never has (a `.mobsf` ignoring `android_task_hijacking1` and
  `android_task_hijacking2`, saying so).
- **fastlane, for `build-ios.yml` and `build-android.yml`.** React Native's
  own Gemfile has CocoaPods but no fastlane: add `gem 'fastlane'`, pinned
  exactly, and run `bundle install`. `fastlane/Fastfile` is one line,
  `import '../node_modules/@blinkbitcoin/app-tooling/fastlane/Fastfile'`, and
  `fastlane/Appfile` reads `IOS_BUNDLE_ID` and `ANDROID_PACKAGE` from the
  environment, as the template's do. fastlane writes `fastlane/README.md` on
  every run, which the format check then reads: add `**/fastlane/README.md`
  to `.gitignore`.

The fingerprint `build-prepare.yml` records is then a sha256 over the tracked
native files and the lockfile rather than `@expo/fingerprint`'s, under the same
names. The per-stack table and caller examples are in the consumer guide's
[Expo or bare](consumer-guide.md#expo-or-bare); `test/fixtures/consumer-bare/`
in this repository is the smallest such app the tests run against.

## Check it before you push

```sh
# what CI will say
pnpm exec check-contract
# what this machine and the pinned tooling say
pnpm exec doctor
```

And when you want the real thing rather than a prediction, the
[Smoke](../.github/workflows/self-smoke.yml) workflow in this repository takes
any repository and ref:

```sh
gh workflow run self-smoke.yml -R blinkbitcoin/shared-workflows \
  -f repository=your-org/your-app -f ref=main -f contract-only=true
```

`contract-only=true` runs the contract check against your repository and stops
there — seconds, and no runners spent on gates that cannot pass yet. Drop it to
run the full suite: Checks, Unit and the Android E2E. Its Prepare and unsigned
Build iOS jobs run only when `repository` is left at its default, the
template, whose bundle identifier, scheme and package they pass; a dispatch
naming your repository skips both, and every bare test app job too. A private repository is not wired yet: the workflow falls
back to `github.token`, which cannot read another private repository. It needs a
`SMOKE_TOKEN` repository secret here (a personal access token with read access
to your repository) **and** a change to `self-smoke.yml` passing it as
`secrets: { consumer-token: ${{ secrets.SMOKE_TOKEN }} }` on each `uses:` call,
as the comment at the top of that workflow says; see
[Secrets policy](consumer-guide.md#secrets-policy).

## Then read the contract

[`consumer-guide.md`](consumer-guide.md) is the full contract: every input,
output and secret, the caller examples to copy, and the
[gotchas encoded](consumer-guide.md#gotchas-encoded) — some fifty hard-won CI
lessons and exactly where each one lives, which is the part worth reading even
if you never adopt any of this.
