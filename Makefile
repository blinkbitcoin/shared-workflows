.DEFAULT_GOAL := help
SHELL := /bin/bash

# Every pinned tool (.mise.toml) is run through $(MISE), so a recipe gets the
# pinned version whoever calls make: a shell with mise activated, CI after
# mise-action, or a caller that activated nothing - a git hook run from an IDE,
# a GUI client or an agent. Otherwise the wrapping is every caller's job, and
# the one that forgets dies on `bats: No such file`. A prefix rather than an
# exported PATH: macOS ships make 3.81, which execs a simple recipe line itself
# and searches the PATH it was started with, not the one the makefile exports.
# No mise, no prefix: the tools are then the caller's to provide, as before.
MISE := $(shell command -v mise >/dev/null 2>&1 && echo 'mise exec --')

# Every recipe line of every gate `make check` runs is timed: $(TIMED) runs it
# through scripts/self/time-step.mjs, which appends how long it took to
# $(TIMING_DIR)/targets.jsonl, and the test targets write a JUnit report beside
# it with each test's time. `check` and `test` end by printing where the time
# went (scripts/self/timing-report.mjs); `make report-timing` prints it again
# for the newest run, including one a failing gate stopped before its report.
# The command after $(TIMED) needs no $(MISE) of its own: time-step.mjs runs
# under mise, and starts the command with mise's PATH.
#
# A run is named once, when make starts (`:=`, not `?=`, which would take a new
# timestamp at every expansion); self-ci names its own, one per job.
ifndef TIMING_RUN
TIMING_RUN := $(shell date +%Y%m%dT%H%M%S)
endif
TIMING_DIR ?= .timing/$(TIMING_RUN)
export TIMING_RUN TIMING_DIR
TIMED = $(MISE) node scripts/self/time-step.mjs $@ --

# The cores to spread a gate over: shellcheck's processes, bats' jobs.
CORES := $(shell getconf _NPROCESSORS_ONLN 2>/dev/null || echo 4)

# shellcheck, actionlint and zizmor: the three linters of the CI code, one
# gate, as `check-ci` is one gate in a consumer.
#
# `find`, not `scripts/*/*.sh`: that glob is fixed at depth 2, so a script one
# directory deeper is skipped silently. Same form as scripts/ci/check-ci.sh.
# shellcheck runs eight scripts per process, one process per core: over the
# repository's 170-odd scripts in one process it took 51 s on eighteen cores,
# and spread out it takes 7. xargs exits non-zero when any process found a
# problem, after every process has finished, so each finding is printed.
#
# The --offline flag of zizmor: the online audits call the GitHub API, and a gate must give
# the same answer without a network. Policy (tag pins allowed) in
# .github/zizmor.yml, passed with --config: zizmor looks for it at the nearest
# directory holding a `.git` *directory*, and a worktree's `.git` is a file, so
# from a worktree nested in another checkout (`.claude/worktrees/<name>/`) it
# would read that checkout's policy instead of this one's.
check-ci: ## Lint the scripts (shellcheck), the workflows and actions (actionlint) and audit their security (zizmor)
	$(TIMED) bash -c "set -o pipefail; find scripts plugins -name '*.sh' -print0 | xargs -0 -n 8 -P $(CORES) shellcheck -x"
	$(TIMED) actionlint -color
	$(TIMED) zizmor --offline --min-severity medium --config .github/zizmor.yml .github
# One bats job per core: the suite is about 2,500 cases that each start a
# handful of processes; on eighteen cores it takes about three minutes, on one
# many times that. `bats --jobs` needs GNU parallel; without it the suite still
# runs, one case at a time. Every test therefore has to stand alone - its own temp
# directory, no fixed wait for a background process (poll for it), no path
# another test writes (see CONTRIBUTING.md).
BATS_JOBS := $(shell command -v parallel >/dev/null 2>&1 && echo $(CORES) || echo 1)
#
# TEST_UNIT_GROUP=<group> runs one of the three groups self-unit.yml's Tests
# matrix splits the suite into, side by side (scripts/self/test-group.sh says
# which file is in which); unset, every file. A group the script does not know
# stops make before bats starts, rather than running nothing and passing.
ifdef TEST_UNIT_GROUP
TEST_UNIT_FILES := $(shell bash scripts/self/test-group.sh $(TEST_UNIT_GROUP) || echo FAILED)
ifneq ($(filter FAILED,$(TEST_UNIT_FILES)),)
$(error scripts/self/test-group.sh could not list TEST_UNIT_GROUP=$(TEST_UNIT_GROUP))
endif
else
TEST_UNIT_FILES := test/
endif
test-unit: ## bats over the scripts, the workflows' shape and the docs' facts, one job per core
	$(TIMED) bats --jobs $(BATS_JOBS) --timing --report-formatter junit --output $(TIMING_DIR) $(TEST_UNIT_FILES)
# packages/app-tooling/versions.json is the one file a version is edited in;
# scripts/lib/versions.sh (and its package copy) and the [tools] block of
# .mise.toml are generated from it. First that nothing generated has drifted
# (fix: node scripts/self/render-versions.mjs --write), then that the workflow
# and action input defaults, which stay hand-written, agree with it.
check-version-pins: ## Fail when versions.sh or .mise.toml is not what versions.json generates, or a workflow default disagrees
	$(TIMED) node scripts/self/render-versions.mjs --check
	$(TIMED) bash scripts/self/check-version-pins.sh
# A package with a build (a `build` script in its package.json) compiles its
# src/ into dist/, and dist/ is committed: an app installs the package from git
# at a commit, where pnpm runs no build, so the built code has to be in the
# tree. build-packages writes it; check-package-builds rebuilds into the tree
# and fails on any difference under a dist/, the way check-version-pins holds
# the generated version files (fix: make build-packages, and commit dist/).
build-packages: ## Build every package's dist/ from its src/: its dependencies from its own lockfile, then its build script
	$(TIMED) bash scripts/self/build-packages.sh
check-package-builds: ## Fail when a package's committed dist/ is not what its src/ builds (fix: make build-packages)
	$(TIMED) bash scripts/self/build-packages.sh --check
# Each package installed the two ways an app gets it, from a commit of the
# working tree (git+file, as an app's package.json names it) and from its
# tarball, into a scratch app: every program answers --help, every export
# loads, and an app file's deliberate type error is caught. Nothing comes from
# GitHub; --registry lets pnpm fetch a dependency its store lacks (story-contract
# has some) from the registry. See scripts/self/test-installed-packages.sh.
test-installed-packages: ## Install every package as an app does, from a local commit and from its tarball, then run its programs, load its exports and typecheck an app file
	$(TIMED) bash scripts/self/test-installed-packages.sh --registry
check-tool-versions: ## Fail when an installed tool is not the version the baseline pins
	$(TIMED) node packages/app-tooling/dist/bin/check-tool-versions.mjs
# Every package under packages/, at 100% lines, branches and functions. The
# exclusions are the tests themselves (node's default, which naming any
# exclusion replaces) and each package's fixtures/: the configuration files a
# preset test evaluates as the consumer has them and the stand-ins for the
# consumer's tools, not code of the package; and each package's dist/, the
# build of its src/, which the tests cover there (a test reaches dist/ only
# through the package's own name, as an app does). Never lower a threshold or
# widen an exclusion to make a change fit.
test-package: ## node:test for every package under packages/, with the 100% coverage gate
	$(TIMED) node --test --experimental-test-coverage \
		--test-reporter=spec --test-reporter-destination=stdout \
		--test-reporter=junit --test-reporter-destination=$(TIMING_DIR)/test-package.xml \
		--test-coverage-lines=100 --test-coverage-branches=100 --test-coverage-functions=100 \
		--test-coverage-exclude='**/*.test.mjs' --test-coverage-exclude='**/*.suite.mjs' --test-coverage-exclude='packages/*/fixtures/**' --test-coverage-exclude='packages/*/dist/**' \
		"packages/*/**/*.test.mjs"
# The Node scripts under scripts/ each have their own node:test file under
# test/, and the gate is 100% of lines, branches and functions over them.
test-scripts: ## node:test for the Node scripts under scripts/, with the 100% coverage gate
	$(TIMED) node --test --experimental-test-coverage \
		--test-reporter=spec --test-reporter-destination=stdout \
		--test-reporter=junit --test-reporter-destination=$(TIMING_DIR)/test-scripts.xml \
		--test-coverage-lines=100 --test-coverage-branches=100 --test-coverage-functions=100 \
		--test-coverage-include='scripts/**/*.mjs' \
		"test/*.test.mjs"
# @blinkbitcoin/story-contract: lint, types, and 100% coverage over src/ and runtime/.
test-story-contract: ## Lint, typecheck and test packages/story-contract (100% coverage)
	$(TIMED) pnpm --dir packages/story-contract install --frozen-lockfile
	$(TIMED) pnpm --dir packages/story-contract check
# The Ruby lanes under packages/app-tooling/fastlane: their unit tests, the
# recorded lane arguments replayed against the real fastlane actions, and the
# package Fastfile loaded by real fastlane. See scripts/self/test-fastlane.sh.
test-fastlane: ## Unit tests of the fastlane lanes the package ships (Ruby; installs the gems into .gems/)
	$(TIMED) bash scripts/self/test-fastlane.sh
check-spell: ## typos over the whole repo
	$(TIMED) typos
check-secrets: ## Scan the whole git history for committed secrets (gitleaks)
	$(TIMED) gitleaks git --redact --no-banner .
# The report is advice, never a gate: the leading `-` lets make carry on past a
# report that fails, so timing adds no way for `make check` (the pre-push hook)
# to fail.
test: test-unit test-package test-story-contract test-scripts test-fastlane test-installed-packages ## Every test suite: bats, the packages, the Node scripts, the Ruby lanes and the packages as an app installs them
	-$(MISE) node scripts/self/timing-report.mjs $(TIMING_DIR)
check: check-ci check-package-builds test-unit test-package test-story-contract test-scripts test-fastlane test-installed-packages check-version-pins check-tool-versions check-spell check-secrets ## Everything self-ci runs
	-$(MISE) node scripts/self/timing-report.mjs $(TIMING_DIR)
report-timing: ## Show where the last check or test run spent its time
	$(MISE) node scripts/self/timing-report.mjs
# Not part of `check`: needs Docker, no GitHub and no pushed branch, and takes a
# few minutes (the Android leg longer). Both run the sealed integration harness
# on the working tree (below); the Android leg is two runs because the Prepare
# scenario runs on the host's platform and the Android build on amd64, and a run
# takes one. See CONTRIBUTING.md, "Running the release pipeline locally".
test-smoke-local: ## Run the Prepare scenario in the sealed integration harness (needs Docker, no GitHub)
	$(MAKE) test-integration SCENARIO=build-prepare
test-smoke-local-android: ## test-smoke-local, then the unsigned Android build scenario (amd64, needs Docker, no GitHub)
	$(MAKE) test-integration SCENARIO=build-prepare
	$(MAKE) test-integration SCENARIO=publish-internal
# Not part of `check`: it needs Docker, builds two images the first time, and
# runs each scenario's workflow under act on a network with no route out. See
# CONTRIBUTING.md, "Running the integration tests".
test-integration: ## Run the isolated integration scenarios in containers (SCENARIO=name for one, SET=slow for the slow set, ARGS=--record to refresh the recorded downloads, ARGS=--record-missing to record only what they lack, ARGS=--refresh-cache to empty the act caches first)
	SET='$(SET)' $(MISE) bash scripts/integration/run.sh $(ARGS) $(SCENARIO)
# Not part of `check`: a live view of the newest run under .integration/, for a
# second terminal while `make test-integration` runs. See CONTRIBUTING.md,
# "Running the integration tests".
watch-integration: ## Watch the newest integration run live, one line per scenario (ARGS='--run <dir>' for another run, ARGS=--once for one frame)
	$(MISE) node scripts/integration/watch.mjs $(ARGS)
# Not part of `check`: frees the integration harness's caches, which no run
# shrinks. See CONTRIBUTING.md, "Running the integration tests".
prune-integration-caches: ## Remove integration caches unused for 14 days: act caches of gone or idle scenarios, unserved proxy entries, unnamed action checkouts, old consumer pins (INTEGRATION_PRUNE_DAYS to change the days)
	$(MISE) bash scripts/integration/prune-caches.sh
# Not part of `check`: needs Xcode, an iOS simulator runtime and the pinned
# Maestro (bash scripts/ci/maestro-install.sh), and takes a few minutes. The
# proof that the E2E ports reach an iOS app at launch: a one-file app on a
# simulator of its own, read back with Maestro (scripts/self/test-launch-arguments.sh).
test-launch-arguments: ## Prove on a real iOS simulator, with the pinned Maestro, that the E2E ports reach an app at launch
	$(MISE) bash scripts/self/test-launch-arguments.sh
# Where a GitHub Actions run spent its time, read with your own gh login:
# make report-run-timing RUN=<run URL> [ARGS='--logs --compare <run URL>'].
# The check is make's own, so an empty RUN names the variable, not just the usage.
report-run-timing: ## Show where a GitHub Actions run spent its time (RUN=<run URL>, ARGS=<more trace-run options>)
	$(if $(RUN),,$(error RUN is empty: make report-run-timing RUN=<run URL> [ARGS='--logs --compare <run URL>']))
	$(MISE) node packages/app-tooling/dist/bin/trace-run.mjs $(RUN) $(ARGS)
# Not part of `check`: it reads the npm registry and GitHub releases, so it
# needs the network, and its verdict moves with each release upstream rather
# than with a change here. self-dependency-age.yml runs it weekly. It checks
# development dependencies only: the npm packages an app takes, this package's
# own devDependencies (--dev-only: its `dependencies` are not read), and the
# tools versions.json pins (GITHUB_TOKEN, when set, lifts the GitHub rate limit).
check-dependency-age: ## Fail when a pinned development dependency or tool is past its age limit (90 days) while a newer release exists - needs the network
	$(MISE) node packages/app-tooling/dist/bin/check-dependency-age.mjs --dev-only \
		--package-json packages/app-tooling/sync/dev-dependencies/package.json \
		--package-json packages/app-tooling/package.json \
		--versions-json packages/app-tooling/versions.json
# Clone-wide, not worktree-scoped: a git worktree shares .git/hooks with the
# main checkout, so this installs the hooks for every worktree of this clone.
setup-hooks: ## Install the git hooks (lefthook) - affects the whole clone, not just this worktree
	$(MISE) lefthook install
help: ## Show this help
	@grep -E '^[a-zA-Z_-]+:.*?## .*$$' $(MAKEFILE_LIST) | sort | awk 'BEGIN {FS = ":.*?## "}; {printf "\033[36m%-16s\033[0m %s\n", $$1, $$2}'
.PHONY: build-packages check-package-builds test-installed-packages check-ci check-secrets report-timing test test-unit test-package test-story-contract test-scripts test-fastlane check-version-pins check-tool-versions check-spell check test-smoke-local test-smoke-local-android test-launch-arguments test-integration prune-integration-caches report-run-timing check-dependency-age setup-hooks help
