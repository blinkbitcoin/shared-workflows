# The shared make targets of an app of this family. The app's Makefile includes
# this file and keeps its own targets after it:
#
#   include node_modules/@blinkbitcoin/app-tooling/sync/app.mk
#
# `check`, `check-code` and `ci` are not here: they are the gates CI runs for
# this app, which depend on its stack and its callers' toggles, so sync-tooling
# writes them into the app's Makefile, between `# app-tooling:start` and
# `# app-tooling:end`, from the same contract the Contract job checks.
#
# Every target belongs to a prefix family, the same way the workflow files do:
# `check-` static gates, `test-` anything that runs tests, `build-` produces an
# artifact, `gen-` writes generated files, `fix-` rewrites files in place,
# `verify-` inspects a built artifact, `setup-` installs a tool, `show-` prints
# something and changes nothing, `sync-` brings the app in step with the shared
# tooling. The few words outside a family are the ones every repository has:
# help, install, setup, doctor and test. A gate CI runs is `pnpm <its script>`,
# so `make check-types` and CI's step run the same thing.
.DEFAULT_GOAL := help
SHELL := /bin/bash

# The directories check-ci's shellcheck reads; an app sets its own before the include.
SHELLCHECK_PATHS ?= scripts

# ---------- Setup ----------
doctor: ## Check the toolchain and whether the app is in sync with the shared tooling
	pnpm exec doctor

install: ## Install dependencies (pnpm, then the Ruby gems) and the git hooks
	pnpm install --frozen-lockfile
	pnpm exec install-gems

setup: install ## Install everything for this OS: toolchain, Maestro, Android SDK and emulator, iOS (ARGS=--yes --boot)
	bash node_modules/@blinkbitcoin/app-tooling/setup/all.sh $(ARGS)

setup-toolchain: install ## mise's pinned tools, watchman, then the dependencies
	bash node_modules/@blinkbitcoin/app-tooling/setup/toolchain.sh $(ARGS)

setup-android: install ## Android SDK, build packages and the emulator; records ANDROID_HOME (ARGS=--yes --boot)
	bash node_modules/@blinkbitcoin/app-tooling/setup/android.sh $(ARGS)

setup-ios: install ## Xcode checks, iOS simulator runtime, CocoaPods (ARGS=--boot)
	bash node_modules/@blinkbitcoin/app-tooling/setup/ios.sh $(ARGS)

setup-maestro: install ## Maestro at the pinned version into ~/.maestro, from the checksummed release archive, where no dev shell provides it
	bash node_modules/@blinkbitcoin/app-tooling/ci/maestro-install.sh

show-ports: ## Print the ports derived from APP_PORT_BASE
	@pnpm exec ports

# ---------- Keeping in step with shared-workflows ----------
sync-tooling: ## Bring the shared npm versions, scripts and configuration up to date (writes)
	pnpm exec sync-tooling

fix-tooling-pin: ## Point the shared tooling package at the commit the workflows pin, relock and sync (writes)
	pnpm exec fix-tooling-pin

check-contract: ## Everything the called shared workflows need from this repository, in one report
	pnpm exec check-contract

# ---------- Quality gates ----------
check-types: ## Type check
	pnpm check:types

check-lint: ## Biome lint, then oxlint for the React and Expo rules
	pnpm check:lint

check-format: ## Check formatting without writing
	pnpm check:format

check-unused: ## Unused files, exports and dependencies
	pnpm check:unused

check-spell: ## Spell check
	pnpm check:spell

check-docs: ## Docs freshness, the AGENTS.md command table, make target names, table widths, diagrams
	pnpm check:docs

check-licenses: ## Production dependency licenses against the allowlist
	pnpm check:licenses

check-expo-health: ## Expo SDK drift (a warning), then expo-doctor
	pnpm check:expo-health

check-audit: ## Vulnerability audit of production dependencies, and lockfile provenance
	pnpm check:audit

# The CI code itself. check:ci runs this target, so the recipe is the commands,
# not `pnpm check:ci`.
check-ci: ## Lint the CI: actionlint, zizmor, shellcheck, locale prefixes, workflow names, ignored directories
	WORKFLOWS_SHELLCHECK_PATHS="$(SHELLCHECK_PATHS)" bash node_modules/@blinkbitcoin/app-tooling/ci/check-ci.sh
	pnpm exec check-shell-locale
	pnpm exec check-workflow-names --group ci=CI --group cd=CD --group pr=PR
	pnpm exec check-ignored-directories

check-secrets: ## Scan the whole git history for committed secrets
	pnpm check:secrets

check-generated: ## Generated files that no longer match their source
	pnpm check:generated

check-prebuild: ## Prebuild both platforms into a temporary directory and assert the plugins' output
	pnpm check:prebuild

check-release: ## Ruby syntax, the fastlane lanes' parse and their unit tests
	pnpm check:release

fix-format: ## Format everything with Biome (writes)
	pnpm exec biome format --write .

fix-lint: ## Apply Biome's and oxlint's own fixes (writes)
	pnpm exec biome lint --write .
	pnpm exec oxlint --fix .

# ---------- Security ----------
# Not in `check` or `ci`: external tools and minutes. Each ends in the verdict
# CI would give for that scanner alone.
check-security: ## Every enabled security scanner, then the verdict
	pnpm exec check-security

check-security-dependencies: ## Known vulnerabilities and malicious packages in the lockfile
	pnpm exec check-security dependencies

check-security-code: ## Static analysis of the app's source
	pnpm exec check-security code

check-security-policy: ## The pnpm install policy: release cooldown, no implicit builds, no trust downgrade
	pnpm exec check-security policy

check-security-sbom: ## The bill of materials from the lockfile into .security/
	pnpm exec check-security sbom

check-security-bundle: ## Export the bundle; flag private variable names, secrets and cleartext URLs in it
	pnpm exec check-security bundle

check-security-mobile: ## Mobile static analysis over the native projects
	pnpm exec check-security mobile

check-security-binaries: ## Checks over built binaries (APK=... and/or IPA=...)
	pnpm exec check-security binaries

check-code-scanning: ## CodeQL code scanning locally, with the configuration CI uses (needs a CodeQL CLI)
	pnpm exec check-code-scanning

check-dependency-age: ## Pinned versions past their age limit while a newer release exists (needs the network; CI runs it weekly)
	pnpm exec check-dependency-age

# ---------- Tests ----------
test-unit: ## Unit and component tests
	pnpm test

test-coverage: ## Tests with the coverage thresholds and the empty-row check (what CI enforces)
	pnpm test:coverage

test-scripts: ## node:test for the scripts, with the 100% coverage gate
	pnpm test:scripts

test-app: ## The shared app suites against this app
	pnpm test:app

test: test-unit check-code ## Unit tests, then the fast code checks

gen-badges: ## Render the CI badges into coverage/badge/
	pnpm exec gen-badges --local

# ---------- Release ----------
build-web: ## Static web export into dist/
	pnpm build:web

show-version: ## Print what CI would build for HEAD
	bash node_modules/@blinkbitcoin/app-tooling/release/resolve-version.sh

# ARTIFACT, not PATH: a variable set on make's command line is exported to every
# recipe, so `make verify-ios PATH=...` would replace the shell's PATH.
verify-ios: ## Verify a built .app, .ipa or .xcarchive (ARTIFACT=... [ARGS=--no-signing])
	@[ -n "$(ARTIFACT)" ] || { echo "usage: make verify-ios ARTIFACT=artifacts/ios/App.xcarchive [ARGS=--no-signing]"; exit 2; }
	bash node_modules/@blinkbitcoin/app-tooling/release/verify-ios.sh "$(ARTIFACT)" $(ARGS)

verify-android: ## Verify an AAB and APK (AAB=... APK=... [ARGS=--cert-sha256 X])
	@[ -n "$(AAB)" ] && [ -n "$(APK)" ] || { echo "usage: make verify-android AAB=artifacts/android/app-release.aab APK=artifacts/android/app-universal.apk"; exit 2; }
	bash node_modules/@blinkbitcoin/app-tooling/release/verify-android.sh "$(AAB)" "$(APK)" $(ARGS)

show-store-notes: ## Preview the store notes for HEAD (TAG=vX.Y.Z uses that release body, PR=N that release pull request's)
	pnpm exec gen-store-notes --preview

help: ## Show this help
	@pnpm exec help

.PHONY: doctor install setup setup-toolchain setup-android setup-ios setup-maestro show-ports sync-tooling fix-tooling-pin check-contract check-types check-lint check-format check-unused check-spell check-docs check-licenses check-expo-health check-audit check-ci check-secrets check-generated check-prebuild check-release fix-format fix-lint check-security check-security-dependencies check-security-code check-security-policy check-security-sbom check-security-bundle check-security-mobile check-security-binaries check-code-scanning check-dependency-age test-unit test-coverage test-scripts test-app test gen-badges build-web show-version verify-ios verify-android show-store-notes help
