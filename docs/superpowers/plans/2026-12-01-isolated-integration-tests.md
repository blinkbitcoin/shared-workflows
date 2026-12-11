# Isolated Integration Tests Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Run every Linux job of every reusable workflow from this working tree:
- in containers, on a sealed network;
- against a pinned fixture consumer and local fakes;
- ending in assertions on what each workflow did and what it tried to reach.

**Architecture:** One `--internal` Docker network per run. act runs in a
container on that network. Fakes join it under the real host names
(`github.com`, `registry.npmjs.org`, ...), with certificates from a test
certificate authority that every image trusts. The fake GitHub serves this
working tree's snapshot, the fixture consumer and mirrored actions over git
smart HTTP, along with the REST and GraphQL calls the workflows make.
Registries and release files go through a proxy that records once and then
replays. Each scenario is a caller workflow plus an `expect.json` that
`assert-run.mjs` checks.

**Tech Stack:**
- bash under `set -euo pipefail` (`scripts/integration/`);
- Node 26 with `node:test` (fakes and assertions);
- Docker, nektos/act at the `versions.json` pin, openssl, `git http-backend`.

**Spec:** `docs/superpowers/specs/2026-12-01-isolated-integration-tests-design.md`

## Global Constraints

- Shell lives in `scripts/integration/`, shellcheck-clean. Each script has its
  own test file: `test/<name>.bats`, or `test/integration-<name>.bats` where
  another script already has that name (the rule `test/script-coverage.bats`
  enforces). It runs the script against `stub_cmd` fakes of docker, act, git
  and openssl. The test file names below use the prefixed form; drop the
  prefix wherever the name is free.
- Each Node script `scripts/integration/<name>.mjs` has its own
  `test/<name>.test.mjs` under `make test-scripts`, at 100% lines, branches and
  functions. Its command line is `main(argv, io)`, behind an `import.meta.main`
  guard.
- Required environment variables use `require_env`, never a bare `${NAME:?}`.
- Locale: `env LC_ALL=C`, never a command prefix.
- Long phases run between `group` and `endgroup`, and each test asserts them
  with `traced`.
- Tests stand alone in parallel: `$BATS_TEST_TMPDIR`, `wait_for`, no fixed
  sleeps, and every assertion ends in `|| fail`.
- Make targets are named for what they do: `test-integration`, never after act
  or Docker. Every recipe line starts with `$(TIMED)`.
- New workflow: `self-integration.yml`, displayed as "Self integration".
- Versions:
  - every image is pinned by digest, and each digest lives in
    `packages/app-tooling/versions.json`;
  - act stays at its `versions.json` pin;
  - no `latest` tag anywhere.
- Nothing in a reusable workflow changes to make it testable. If a workflow
  must change, that is a finding, reported as its own pull request.
- Docs and diagrams change in the same commit as the behaviour they describe:
  the AGENTS.md command table and testing map, CONTRIBUTING.md, docs/README.md,
  the `<!--count:...-->` markers.
- Commits are conventional, with scope `test`, `self` or `ci`. Nothing is
  pushed until the user asks.
- Scenario runs never need a secret, a network route out, or a pushed branch.

## Review Focus

1. **A workflow reaching a host no fake covers** must fail within seconds,
   naming the host. A DNS miss or a refused connection is reported by the
   resolver sink. It must never hang until the job timeout.
   *Pinned in Task 3:* `run.sh` reports an unresolved host with the host name.
2. **A replay miss** (a new dependency, or a moved pin) must fail naming the
   URL and the command that records it. *Pinned in Task 4.*
3. **Two runs at once, or a run killed mid-way,** must leave no network,
   container or lock behind, and must not touch another checkout's run.
   *Pinned in Task 3*, as `smoke-local.sh` does today.
4. **A dirty working tree** (modified, staged, untracked-but-not-ignored
   files) must be tested exactly as it is on disk. Ignored files must stay
   out. *Pinned in Task 5.*
5. **An arm64 macOS host:** amd64 jobs run emulated. A scenario needing KVM
   (Android E2E) is skipped with that reason printed, and counted as skipped,
   never passed. *Pinned in Task 11.*

---

### Task 1: Spike: act in a sealed network against a fake `github.com`

Retires the spec's three risks before anything is built on them. The
deliverable is a decision record and a passing throwaway scenario. The code is
kept only if the decision says so.

**Files:**
- Create: `docs/decisions/app-0030-integration-tests-sealed-network.md` (take
  the next free number in `docs/decisions/README.md`)
- Create, then delete at the end of the task: a spike directory under
  `$TMPDIR`

- [ ] **Step 1:** In the spike directory, make a test certificate authority and
  a server certificate. The certificate's subject alternative names are
  `github.com`, `api.github.com` and `codeload.github.com`.
- [ ] **Step 2:** Serve a bare repository as `github.com/x/y` with
  `git http-backend` behind a 30-line Node HTTPS server. Put it on
  `docker network create --internal spike`, with those three names as aliases.
- [ ] **Step 3:** Build a runner image from the catthehacker image pinned by
  digest, adding the authority to `/usr/local/share/ca-certificates` (then
  `update-ca-certificates`).
- [ ] **Step 4:** Run act in a container: Docker socket mounted, on the same
  network, `--network spike`, `-P ubuntu-latest=<runner image>`, the artifact
  server bound to the act container's address. The workflow it runs:
  1. checks out `x/y` with `actions/checkout`, the action itself fetched from
     the fake as a mirror;
  2. uploads an artifact;
  3. a second job downloads it;
  4. echoes `${{ job.workflow_sha }}`.
- [ ] **Step 5:** Expected: both jobs succeed; the checkout is the fake's
  commit; `job.workflow_sha` equals the local clone's HEAD; and
  `curl https://example.com` inside a job fails at once with a resolution
  error.
- [ ] **Step 6:** Write the decision record:
  - which of the three risks held;
  - the exact act flags that worked;
  - if a risk failed, which fallback from the spec replaces it.

  Tasks 3-6 use exactly those flags.
- [ ] **Step 7:** Commit the record: `docs(test): record how integration runs are sealed`.

### Task 2: The test certificate authority and the runner images

**Files:**
- Create: `scripts/integration/test-ca.sh`
- Create: `test/integration/images/runner.Dockerfile`
- Create: `test/integration/images/act.Dockerfile`
- Create: `scripts/integration/build-images.sh`
- Modify: `packages/app-tooling/versions.json`: an `integration` block holding
  the two base image digests; then run `node scripts/self/render-versions.mjs --write`
- Test: `test/integration-test-ca.bats`, `test/integration-build-images.bats`

**Interfaces:**
- Produces:
  - `test-ca.sh DIR HOST...`: writes `DIR/ca.pem`, `DIR/server.pem` and
    `DIR/server-key.pem`; every HOST is a SAN of `server.pem`; it fails on an
    empty HOST list.
  - `build-images.sh CA_PEM`: prints two image tags, one per line, as
    `integration-runner:<hash>` and `integration-act:<hash>`, where `<hash>`
    is `cksum` of the Dockerfile, the base digest and `CA_PEM`. It builds only
    when a tag is missing.
- The runner image trusts the authority in three places: the system store,
  `NODE_EXTRA_CA_CERTS=/etc/integration/ca.pem` and
  `SSL_CERT_FILE=/etc/ssl/certs/ca-certificates.crt`, plus a Java truststore
  import for every JDK in the image.

- [ ] **Step 1:** Write `test/integration-test-ca.bats`. It runs the real
  openssl and asserts:
  - `openssl verify -CAfile ca.pem server.pem` passes;
  - the SANs listed by `openssl x509 -ext subjectAltName` equal the hosts
    given;
  - no hosts → status 1, with `usage:` in the output.
- [ ] **Step 2:** Run `bats test/integration-test-ca.bats`. Expected: FAIL (no
  script).
- [ ] **Step 3:** Implement `test-ca.sh`: openssl, an EC P-256 key, 2-day
  validity. A config file in `mktemp` carries `subjectAltName`.
- [ ] **Step 4:** Write `test/integration-build-images.bats`, with docker
  stubbed:
  - an existing tag skips `docker build`;
  - a missing tag builds with `--build-arg BASE=<digest from versions.json>`;
  - a failed build exits non-zero, naming the image;
  - the `Build integration images` group is traced.
- [ ] **Step 5:** Implement `build-images.sh` and both Dockerfiles, until both
  bats files pass.
- [ ] **Step 6:** Run `make check-version-pins`. Expected: PASS.
- [ ] **Step 7:** Commit: `test(test): add the integration certificate authority and images`.

### Task 3: The run harness and the sealed network

**Files:**
- Create: `scripts/integration/run.sh`
- Create: `test/integration/scenarios/hello/{caller.yml,event.json,expect.json}`
- Modify: `Makefile`: target `test-integration` (`## Run the isolated
  integration scenarios in containers (SCENARIO=name for one, ARGS=--record to
  refresh the recorded downloads)`), which runs `scripts/integration/run.sh $(ARGS) $(SCENARIO)`; the AGENTS.md
  command table; CONTRIBUTING.md "Running the integration tests"
- Test: `test/integration-run.bats`

**Interfaces:**
- Consumes: `test-ca.sh`, `build-images.sh` (Task 2), and the flags recorded in
  Task 1.
- Produces: `run.sh [--record] SCENARIO...` (no scenario means all of them).
  Each run writes `.integration/<UTC run id>/<scenario>/` (gitignored). The
  directory holds:
  - `act.jsonl` (`act --json`);
  - `artifacts/`;
  - `github-state.json`;
  - `requests.jsonl`, one JSON line per request any fake saw:
    `{service, host, method, path, status}`;
  - `verdict.json`, written by Task 9.
- Network name: `integration-<run id>-<checkout cksum>`. Lock:
  `$XDG_CACHE_HOME/shared-workflows-integration/<checkout cksum>.lock`, the
  same pattern as `smoke-local.sh:112-131`.
- Exit codes: 0 when every scenario passed; 1 when any failed; 2 on a usage or
  setup error.
- The resolver sink: a container answering every name nobody aliases, and
  every connection to it, by logging `{service:"sink", host}` and closing at
  once.

- [ ] **Step 1:** Write `test/integration-run.bats`, with docker, act, git and
  openssl stubbed. Cases:
  - creates the internal network and removes it on success, on failure and on
    SIGINT;
  - a second run from the same checkout is refused while the first is alive;
  - a stale lock is cleared;
  - an unknown scenario exits 2, naming it;
  - a sink entry in `requests.jsonl` fails the scenario, naming the host;
  - groups `Make the test authority`, `Start the fakes`, `Run <scenario>` and
    `Remove the network` are traced.
- [ ] **Step 2:** Run it. Expected: FAIL.
- [ ] **Step 3:** Implement `run.sh`. Every fake from later tasks starts
  through one function, `start_fake NAME IMAGE ALIAS...`, so later tasks add
  one call each.
- [ ] **Step 4:** The `hello` scenario: one job that checks out the consumer
  (the fake GitHub comes in Task 6, so for now an empty bare repository) and
  prints `ok`. Its `expect.json` is `{"jobs": {"hello": "success"}}`.
- [ ] **Step 5:** Run `make test-integration SCENARIO=hello`. Expected: exit
  0, with the network gone afterwards (`docker network ls` holds no
  `integration-`).
- [ ] **Step 6:** Commit: `test(test): run integration scenarios on a sealed network`.

### Task 4: The package proxy, record and replay

**Files:**
- Create: `scripts/integration/package-proxy.mjs`
- Modify: `run.sh`: start it with the allow list below; pass `--record` through
- Test: `test/package-proxy.test.mjs`

**Interfaces:**
- Produces:
  - `createPackageProxy({ allow, mode, cacheDir, log, fetchImpl }) -> (req, res) => void`
  - `main(argv, io)`, with flags `--allow HOST`... `--mode record|replay`,
    `--cache DIR` and `--port N`.
- Cache key: `sha256(method + ' ' + host + path)`. The cache stores the body
  plus `{status, headers}` (minus `date` and `set-cookie`).
- Allow list, also the aliases `run.sh` gives the proxy:
  - `registry.npmjs.org`
  - `rubygems.org`, `index.rubygems.org`
  - `repo.maven.apache.org`, `repo1.maven.org`
  - `dl.google.com`, `maven.google.com`
  - `plugins.gradle.org`, `services.gradle.org`, `downloads.gradle.org`
  - `objects.githubusercontent.com`, `release-assets.githubusercontent.com`
  - `nodejs.org`, `mise.jdx.dev`
  - `semgrep.dev`
  - `pypi.org`, `files.pythonhosted.org` (semgrep is installed with pip)

- [ ] **Step 1:** Write `test/package-proxy.test.mjs`:
  - record stores and logs, and replay answers from the store byte for byte;
  - a replay miss gives `599` with the body
    `not recorded: GET <host><path> - run make test-integration ARGS=--record`;
  - a host not on the allow list gives `403`, logged as `denied`;
  - in record mode, an upstream error is passed through with its status and
    logged;
  - a redirect is followed only to an allowed host;
  - `main` refuses an unknown flag with exit 2.
- [ ] **Step 2:** Run it under `make test-scripts`. Expected: FAIL.
- [ ] **Step 3:** Implement it with `node:https` (server: the Task 2
  certificate) and `fetch` upstream.
- [ ] **Step 4:** Run `make test-scripts`. Expected: PASS at 100%.
- [ ] **Step 5:** Commit: `test(test): record and replay registries for integration runs`.

### Task 5: The snapshot, the fixture consumer and the action mirror

**Files:**
- Create: `scripts/integration/snapshot.sh`
- Create: `scripts/integration/mirror-actions.sh`
- Create: `scripts/integration/consumer.sh`
- Create: `test/integration/consumer.json`
- Test: `test/integration-snapshot.bats`, `test/integration-mirror-actions.bats`,
  `test/integration-consumer.bats`

**Interfaces:**
- Produces:
  - `snapshot.sh REPOS_DIR`: writes `REPOS_DIR/blinkbitcoin/shared-workflows.git`
    (bare) holding one commit of the working tree, then prints its sha. The
    tree includes untracked-but-not-ignored files, built with a temporary
    `GIT_INDEX_FILE`; the user's index and refs are never touched.
  - `mirror-actions.sh CACHE_DIR REPOS_DIR`: for every `uses: owner/repo[/path]@ref`
    in `.github/workflows/*.yml` and `.github/actions/*/action.yml`, ensures a
    mirror in `CACHE_DIR` holding that ref (fetched from the real GitHub
    outside the run, once), then clones it bare into `REPOS_DIR/owner/repo.git`.
    A 40-character ref must resolve to exactly that commit, or the script
    fails.
  - `consumer.json`: `{ "repository": "blinkbitcoin/react-native-mobile-template", "sha": "<40 chars>" }`.
  - `consumer.sh CACHE_DIR REPOS_DIR SNAPSHOT_SHA`: writes the consumer's bare
    repository. Its `main` is one commit on `consumer.json`'s sha, which pins
    `@blinkbitcoin/app-tooling` to `SNAPSHOT_SHA` with the package's own pin
    program (`packages/app-tooling/lib/pin.mjs`) and refreshes `pnpm-lock.yaml`
    through the package proxy.

- [ ] **Step 1:** Write `test/integration-snapshot.bats`. It covers each case
  from Review Focus 4: a modified file, a staged file, an untracked file and an
  ignored file. It asserts on `git -C REPOS_DIR/... ls-tree -r`:
  - the snapshot holds the first three and not the ignored one;
  - `git status --porcelain` in the working tree is byte-identical before and
    after.
- [ ] **Step 2:** Write `test/integration-mirror-actions.bats`, with git
  stubbed:
  - each unique `owner/repo@ref` is fetched once;
  - a sha pin that resolves elsewhere fails, naming the file and line;
  - a local `./` use is ignored.
- [ ] **Step 3:** Write `test/integration-consumer.bats`, with pnpm and node
  stubbed:
  - the pin program is called with `SNAPSHOT_SHA`;
  - a failed lockfile refresh fails, naming the proxy log.
- [ ] **Step 4:** Run the three files. Expected: FAIL.
- [ ] **Step 5:** Implement the three scripts, and wire them into `run.sh`
  before `Start the fakes`.
- [ ] **Step 6:** Run the three files. Expected: PASS.
- [ ] **Step 7:** Commit: `test(test): snapshot the tree and pin the fixture consumer for integration runs`.

### Task 6: The fake GitHub: git, codeload, release downloads

**Files:**
- Create: `scripts/integration/fake-github.mjs`
- Test: `test/fake-github.test.mjs`

**Interfaces:**
- Consumes: `REPOS_DIR` (Task 5), and the proxy's address (Task 4) for release
  downloads.
- Produces: `createFakeGitHub({ reposDir, proxyUrl, log, state }) -> (req, res) => void`,
  routing by the `host` header:
  - `github.com`:
    - `/<o>/<r>(.git)?/info/refs`, `/git-upload-pack` and `/git-receive-pack`
      go to `git http-backend` (`GIT_PROJECT_ROOT=reposDir`,
      `GIT_HTTP_EXPORT_ALL=1`). A receive-pack is a push; it is recorded in the
      state as `pushes[]`, with `{repository, ref, sha}`.
    - `/<o>/<r>/releases/download/<tag>/<asset>` is forwarded to the proxy.
  - `codeload.github.com/<o>/<r>/tar.gz/<ref>` serves `git archive --prefix=<r>-<sha>/`.
  - `api.github.com` and `uploads.github.com` go to the REST handlers of
    Task 7.
  - `GET /__state` returns the state as JSON.

- [ ] **Step 1:** Write `test/fake-github.test.mjs` against a real bare
  repository in a temporary directory, through an in-process server:
  - `git clone https://github.com/x/y` works, with `GIT_SSL_CAINFO` set to the
    test authority;
  - a push lands and is recorded in `pushes`;
  - the codeload tarball unpacks to the commit's tree;
  - a release download is forwarded to the proxy URL with its path unchanged;
  - an unknown host or path gives `501`, logged as `undeclared`.
- [ ] **Step 2:** Run it. Expected: FAIL.
- [ ] **Step 3:** Implement it. Replace the Task 3 placeholder bare repository
  with this fake in `run.sh`, as
  `start_fake github … github.com api.github.com codeload.github.com uploads.github.com`.
- [ ] **Step 4:** Run `make test-scripts`, then `make test-integration SCENARIO=hello`
  with `hello` changed to check out the real fixture consumer. Expected: PASS.
- [ ] **Step 5:** Commit: `test(test): serve the snapshot, the consumer and the actions from a fake GitHub`.

### Task 7: The fake GitHub: REST and GraphQL state

**Files:**
- Create: `scripts/integration/fake-github-api.mjs`
- Test: `test/fake-github-api.test.mjs`

**Interfaces:**
- Produces: `createApi(state, log) -> (req, res, body) => boolean`. It returns
  false for an undeclared route, so the caller answers `501`. It handles
  exactly the calls in the inventory (spec §3); each route cites the script
  line that makes the call, in a comment:
  - git refs: GET, POST and DELETE on `/repos/:o/:r/git/ref(s)/...`;
  - releases: list, view by tag, create, edit, delete, asset upload on
    `uploads.github.com`, and asset download;
  - Actions: runs list, rerun-failed, cancel, `POST /repos/:o/:r/actions/workflows/:id/dispatches`;
  - pull requests: `gh pr list`; `gh pr view` and `gh pr edit` through
    `POST /graphql`, matching the operations `gh` sends by `operationName`;
  - `POST /app/installations/:id/access_tokens`, and
    `GET /repos/:o/:r/installation`;
  - SARIF uploads: `POST /repos/:o/:r/code-scanning/sarifs`.
- State shape:
  `{ refs: {}, releases: [], runs: [], dispatches: [], pulls: [], pushes: [], sarifs: [] }`,
  seeded per scenario from an optional `test/integration/scenarios/<name>/github.json`.

- [ ] **Step 1:** Write `test/fake-github-api.test.mjs`. It drives each route
  with the real `gh` binary where the route is a `gh` call (`GH_HOST`, and
  `GH_TOKEN=x`, with the server trusted through `SSL_CERT_FILE`), and with
  `fetch` otherwise. It asserts:
  - the state after each call;
  - a `GET` of a missing ref gives `404` (`reserve-tag.sh` relies on it);
  - creating an existing ref gives `422`;
  - an unknown GraphQL operation returns false.
- [ ] **Step 2:** Run it. Expected: FAIL.
- [ ] **Step 3:** Implement it, and mount it inside `fake-github.mjs`.
- [ ] **Step 4:** Run `make test-scripts`. Expected: PASS at 100%.
- [ ] **Step 5:** Commit: `test(test): answer the GitHub calls the workflows make from fake state`.

### Task 8: The other fakes: AI (LLM) stub, store sinks, OTA

**Files:**
- Modify: `run.sh`:
  - `start_fake llm` runs `packages/app-tooling/lib/openai-stub.mjs`, aliased
    to `api.openai.com` and `api.anthropic.com`;
  - `start_fake stores` runs the sink, aliased to
    `api.appstoreconnect.apple.com`, `androidpublisher.googleapis.com`,
    `oauth2.googleapis.com`, `connect-api.cloud.huawei.com` and
    `connect-drcn.dbankcloud.cn`;
  - `start_fake ota` runs the `deploy/ota` image, pinned by digest, with a
    generated key and `EOO_TOKENS=internal:t,beta:t,production:t`.
- Modify: `deploy/ota/README.md`: drop "unverified" for whatever this task
  verifies.
- Test: extend `test/integration-run.bats`

- [ ] **Step 1:** Find the host `eoas publish` sends to. Read the
  `npx eoas@$OTA_CLI_VERSION` source at the pinned version. Record the host,
  and how it is configured, in the decision record from Task 1. If it cannot be
  pointed at the local server without changing `publish-ota.yml`, stop and
  report it as a finding.
- [ ] **Step 2:** Find the Huawei plugin's AppGallery hosts in its gem source,
  and add any missing one to the sink aliases.
- [ ] **Step 3:** Extend `test/integration-run.bats`:
  - the three fakes start with those aliases;
  - an OTA container that is not healthy within 60 s (`wait_for`) fails the
    run, naming `deploy/ota`;
  - any `stores` entry in `requests.jsonl` fails the scenario, naming the host.
- [ ] **Step 4:** Implement it. Run the bats file. Expected: PASS.
- [ ] **Step 5:** Commit: `test(test): stand in for the AI provider, the stores and the OTA server`.

### Task 9: Expectations and the verdict

**Files:**
- Create: `scripts/integration/assert-run.mjs`
- Test: `test/assert-run.test.mjs`

**Interfaces:**
- Consumes: a run directory (Task 3 layout).
- Produces: `assertRun(runDir, expect) -> { ok: boolean, failures: string[] }`
  and `main(argv, io)` (`assert-run RUN_DIR EXPECT_JSON`, which writes
  `verdict.json`; exit 0 or 1). `expect.json` fields, all optional except
  `jobs`:

  ```json
  {
    "jobs": { "<job id from act --json>": "success|failure|skipped" },
    "artifacts": ["build-info"],
    "github": { "refs": {"tags/v1.2.3": "<any>"}, "releases": [{"tag": "v1.2.3", "assets": ["app.aab"]}], "pushes": [{"ref": "refs/heads/gh-pages"}] },
    "requests": { "stores": 0, "undeclared": 0, "denied": 0, "missed": 0, "sink": 0, "ota": ">=1" }
  }
  ```

  `"<any>"` matches any value. `">=N"` compares counts. Absent `requests` keys
  default to 0 for `stores`, `undeclared`, `denied`, `missed` and `sink`.

- [ ] **Step 1:** Write `test/assert-run.test.mjs`: one passing run directory,
  and one failure per field. Each failure message names the field and both
  values, for example `jobs.prepare: expected success, got failure`. It also
  covers that the defaults above apply when `requests` is absent.
- [ ] **Step 2:** Run it. Expected: FAIL. Implement. Run it. Expected: PASS at
  100%.
- [ ] **Step 3:** Call `assert-run` at the end of each scenario in `run.sh`.
  Print a table of scenario, result and seconds at the end.
- [ ] **Step 4:** Commit: `test(test): check each integration scenario against its expectations`.

### Task 10: Scenarios for the checks and builds

**Files:**
- Create: `test/integration/scenarios/{check,test-unit,build-prepare,build-android,build-web,check-security,check-code-scanning}/{caller.yml,event.json,expect.json}`
- Test: `test/integration-scenarios.bats`. It is shape-only: every scenario
  directory has the three files; every caller `uses:` a local
  `./.github/workflows/*.yml`; every reusable workflow except the macOS-only
  ones is named by at least one scenario.

Each caller passes the inputs `self-smoke-local.yml` and `self-smoke.yml` pass
today, plus:
- **build-prepare:** `reserve-tag: true`. Expect `github.refs` to hold the
  reserved tag and the `build-info` artifact.
- **build-android:** `android-signing-enabled: false`. Expect the
  `android-apk` and `android-aab` artifacts.
- **check-security:** provider `openai` with `OPENAI_BASE_URL` set to the
  stub. Expect the verdict job to succeed, and at least one `security-sarif-*`
  artifact.
- **check-code-scanning:** expect `github.sarifs` to hold one entry when the
  event is a push to the default branch.
- **build-web:** `deploy: false`. Expect `web-dist`.

- [ ] **Step 1:** Write `test/integration-scenarios.bats`. Run it. Expected:
  FAIL, naming every workflow without a scenario.
- [ ] **Step 2:** Add the seven scenarios. Run
  `make test-integration ARGS=--record SCENARIO=<each>` once, then
  `make test-integration SCENARIO=<each>` (replay). Expected: each passes on
  replay with `missed: 0`.
- [ ] **Step 3:** Record every finding where a workflow fails for a reason
  outside the harness, as a separate issue or pull request. Never patch it
  here.
- [ ] **Step 4:** Commit: `test(test): integration scenarios for the check and build workflows`.

### Task 11: Scenarios for test-e2e on Android, the publish and pr workflows

**Files:**
- Create: `test/integration/scenarios/{test-e2e-android,publish-internal,publish-beta,publish-production,publish-store-listing,publish-store,publish-ota,publish-github-release,publish-retry,publish-badges,pr-closed,pr-release,pr-store-notes,pr-title}/...`
- Modify: `run.sh`: a scenario whose `expect.json` has `"needs": ["kvm"]`
  is skipped when `/dev/kvm` is absent from the Docker host, printing
  `skipped test-e2e-android: needs KVM (absent on this host)` and counting it
  as skipped, never as passed.
- Test: extend `test/integration-run.bats` with the KVM skip, and update
  `test/integration-scenarios.bats`, which must now pass.

Expectations, in summary:
- **publish-internal:** `store-uploads-enabled: true`, `dry-run: true`,
  `ota-enabled: true`. Expect:
  - a GitHub release with assets;
  - `requests.ota >= 1`;
  - `requests.stores: 0`.
- **publish-badges, pr-closed:** expect `pushes` to `refs/heads/gh-pages`.
- **pr-store-notes:** `DRY_RUN` off, against a pull request seeded in
  `github.json`. Expect the pull request body edited.
- **publish-retry:** a failed run seeded in `github.json`. Expect a rerun
  recorded.
- **pr-release:** expect a dispatch per release pull request.
  `release-please-action`'s calls not yet declared fail as `undeclared`; add
  each one to Task 7's API, with a test, before this scenario passes.

- [ ] **Step 1:** Extend `test/integration-run.bats` with the KVM case. Run
  it. Expected: FAIL. Implement it. Expected: PASS.
- [ ] **Step 2:** Add the scenarios. Record, then replay, as in Task 10.
- [ ] **Step 3:** Run `bats test/integration-scenarios.bats`. Expected: PASS.
  Every Linux reusable workflow is covered.
- [ ] **Step 4:** Commit: `test(test): integration scenarios for E2E, publish and pull request workflows`.

### Task 12: The nightly workflow, the docs, and retiring the act smoke

**Files:**
- Create: `.github/workflows/self-integration.yml` (nightly cron plus
  `workflow_dispatch`, `contents: read`, `ubuntu-latest`). It restores the
  proxy cache with `actions/cache`, keyed on
  `hashFiles('test/integration/consumer.json', 'packages/app-tooling/versions.json', '.github/workflows/*.yml')`.
  It runs replay, and records only on a cache miss. It uploads
  `.integration/` as an artifact on failure.
- Modify:
  - `test/self-workflows.bats`: the shape of that workflow;
  - AGENTS.md: the testing map row, "Nothing here checks out a consumer", and
    the rule about `make test-smoke-local` before a pull request (now
    `make test-integration SCENARIO=build-prepare`);
  - CONTRIBUTING.md, `docs/README.md`, README.md's workflow count;
  - `docs/consumer-guide.md` only if a finding changed a workflow.
- Delete, after the scenarios have been green nightly for 14 days: the
  `scripts/self/smoke-local.sh` and `self-smoke-local.yml` family; their bats
  tests; their two make targets and their rows in the AGENTS.md command table.
  `self-smoke.yml` stays, for macOS and the live template.

- [ ] **Step 1:** Extend `test/self-workflows.bats`. Run it. Expected: FAIL.
  Add the workflow. Expected: PASS.
- [ ] **Step 2:** Update the docs. Run `make check`. Expected: PASS, including
  `docs-facts` and `docs-contract`.
- [ ] **Step 3:** Commit: `ci(self): run the integration scenarios nightly`.
- [ ] **Step 4 (14 days later):** Remove the act smoke family and its docs.
  The 14 days start at the first green `self-integration.yml` run after this
  branch merges; nothing here has run nightly before that.
  `git grep smoke-local` holds only CHANGELOG.md and `docs/superpowers/`. Run
  `make check`. Commit:
  `test(self)!: replace the act smoke with the integration scenarios`. Its
  `BREAKING CHANGE:` footer names the two removed make targets; no consumer
  uses them.
