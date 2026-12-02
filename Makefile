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
# One bats job per core: the suite is about 1,200 cases that each start a
# handful of processes, so on one core it took eight minutes and on eighteen it
# takes two. `bats --jobs` needs GNU parallel; without it the suite still runs,
# one case at a time. Every test therefore has to stand alone - its own temp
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
check-tool-versions: ## Fail when an installed tool is not the version the baseline pins
	$(TIMED) node packages/app-tooling/bin/check-tool-versions.mjs
# Every package under packages/, at 100% lines, branches and functions. The
# exclusions are the tests themselves (node's default, which naming any
# exclusion replaces) and each package's fixtures/: the configuration files a
# preset test evaluates as the consumer has them and the stand-ins for the
# consumer's tools, not code of the package. Never lower a threshold or widen
# an exclusion to make a change fit.
test-package: ## node:test for every package under packages/, with the 100% coverage gate
	$(TIMED) node --test --experimental-test-coverage \
		--test-reporter=spec --test-reporter-destination=stdout \
		--test-reporter=junit --test-reporter-destination=$(TIMING_DIR)/test-package.xml \
		--test-coverage-lines=100 --test-coverage-branches=100 --test-coverage-functions=100 \
		--test-coverage-exclude='**/*.test.mjs' --test-coverage-exclude='**/*.suite.mjs' --test-coverage-exclude='packages/*/fixtures/**' \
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
# The Ruby lanes under packages/app-tooling/fastlane: their unit tests, the
# recorded lane arguments replayed against the real fastlane actions, and the
# package Fastfile loaded by real fastlane. See scripts/self/test-fastlane.sh.
test-fastlane: ## Unit tests of the fastlane lanes the package ships (Ruby; installs the gems into .gems/)
	$(TIMED) bash scripts/self/test-fastlane.sh
# The line coverage of the bash scripts under scripts/: the whole bats suite
# again, under bashcov, one bats file per core, about twice as long as
# test-unit (scripts/self/check-coverage-scripts.sh says how it follows copies
# and why it needs a bash of 4.1 or later). Fails when the total is below
# COVERAGE_TOTAL_FLOOR percent or a script is below COVERAGE_FILE_FLOOR. Both
# are only ever raised, never lowered to make a change fit: the total is the
# coverage measured when the gate came in, rounded down (20: 20.29% over a
# subset of 24 bats files, measured while the full suite could not run; raise it
# to the full suite's number once measured). The report, every
# script with the lines no test ran, is .coverage/scripts/report.txt.
COVERAGE_TOTAL_FLOOR := 20
COVERAGE_FILE_FLOOR := 0
check-coverage-scripts: ## Line coverage of the bash scripts under scripts/ over the bats suite (bashcov), failing below its floors
	$(TIMED) env COVERAGE_TOTAL_FLOOR=$(COVERAGE_TOTAL_FLOOR) COVERAGE_FILE_FLOOR=$(COVERAGE_FILE_FLOOR) bash scripts/self/check-coverage-scripts.sh
check-spell: ## typos over the whole repo
	$(TIMED) typos
check-secrets: ## Scan the whole git history for committed secrets (gitleaks)
	$(TIMED) gitleaks git --redact --no-banner .
# The report is advice, never a gate: the leading `-` lets make carry on past a
# report that fails, so timing adds no way for `make check` (the pre-push hook)
# to fail.
test: test-unit test-package test-scripts test-fastlane ## Every test suite: bats, the packages, the Node scripts and the Ruby lanes
	-$(MISE) node scripts/self/timing-report.mjs $(TIMING_DIR)
check: check-ci test-unit test-package test-scripts test-fastlane check-coverage-scripts check-version-pins check-tool-versions check-spell check-secrets ## Everything self-ci runs
	-$(MISE) node scripts/self/timing-report.mjs $(TIMING_DIR)
report-timing: ## Show where the last check or test run spent its time
	$(MISE) node scripts/self/timing-report.mjs
# Not part of `check`: needs Docker and a pushed branch, and takes a few minutes
# (the Android leg longer). See CONTRIBUTING.md, "Running the release pipeline
# locally".
test-smoke-local: ## Run Prepare against the template with act (the Linux jobs, in Docker; needs a pushed branch)
	$(MISE) bash scripts/self/smoke-local.sh
test-smoke-local-android: ## test-smoke-local, then the unsigned Android build
	$(MISE) bash scripts/self/smoke-local.sh --android
# Not part of `check`: it needs Docker, builds two images the first time, and
# runs each scenario's workflow under act on a network with no route out. See
# CONTRIBUTING.md, "Running the integration tests".
test-integration: ## Run the isolated integration scenarios in containers (SCENARIO=name for one, SET=slow for the slow set, ARGS=--record to refresh the recorded downloads, ARGS=--refresh-cache to empty the act caches first)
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
# Where a GitHub Actions run spent its time, read with your own gh login:
# make report-run-timing RUN=<run URL> [ARGS='--logs --compare <run URL>'].
# The check is make's own, so an empty RUN names the variable, not just the usage.
report-run-timing: ## Show where a GitHub Actions run spent its time (RUN=<run URL>, ARGS=<more trace-run options>)
	$(if $(RUN),,$(error RUN is empty: make report-run-timing RUN=<run URL> [ARGS='--logs --compare <run URL>']))
	$(MISE) node packages/app-tooling/bin/trace-run.mjs $(RUN) $(ARGS)
# Not part of `check`: it reads the npm registry and GitHub releases, so it
# needs the network, and its verdict moves with each release upstream rather
# than with a change here. self-dependency-age.yml runs it weekly. It checks
# development dependencies only: the npm packages an app takes, this package's
# own devDependencies (--dev-only: its `dependencies` are not read), and the
# tools versions.json pins (GITHUB_TOKEN, when set, lifts the GitHub rate limit).
check-dependency-age: ## Fail when a pinned development dependency or tool is past its age limit (90 days) while a newer release exists - needs the network
	$(MISE) node packages/app-tooling/bin/check-dependency-age.mjs --dev-only \
		--package-json packages/app-tooling/sync/dev-dependencies/package.json \
		--package-json packages/app-tooling/package.json \
		--versions-json packages/app-tooling/versions.json
# Clone-wide, not worktree-scoped: a git worktree shares .git/hooks with the
# main checkout, so this installs the hooks for every worktree of this clone.
setup-hooks: ## Install the git hooks (lefthook) - affects the whole clone, not just this worktree
	$(MISE) lefthook install
help: ## Show this help
	@grep -E '^[a-zA-Z_-]+:.*?## .*$$' $(MAKEFILE_LIST) | sort | awk 'BEGIN {FS = ":.*?## "}; {printf "\033[36m%-16s\033[0m %s\n", $$1, $$2}'
.PHONY: check-ci check-coverage-scripts check-secrets report-timing test test-unit test-package test-scripts test-fastlane check-version-pins check-tool-versions check-spell check test-smoke-local test-smoke-local-android test-integration prune-integration-caches report-run-timing check-dependency-age setup-hooks help
