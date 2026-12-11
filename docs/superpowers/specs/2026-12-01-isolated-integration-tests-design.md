# Isolated integration tests of the reusable workflows: design

Date: 2026-12-01. Status: proposed.

## Problem

Of the 23 reusable workflows, six are ever executed by this repository, and
none in isolation:

- `build-prepare` and `build-android` run under act by hand
  (`make test-smoke-local`). They clone this repository and the template from
  GitHub, so the branch must be pushed first.
- `check`, `test-unit` and `test-e2e` run weekly on GitHub against the
  template's live `main` (`self-smoke.yml`).
- `pr-store-notes` runs on every pull request against the live template.
- `pr-release` runs only as the real release.

The other seventeen only ever run inside a consumer:

- `build-ios` and `build-web`;
- `check-security` and `check-code-scanning`;
- `pr-closed`, `pr-title`;
- every `publish-*` workflow.

That is how v0.6.0 broke every consumer's release with `make check` green.
Every run that does exist depends on state outside it (GitHub, the template's
`main`, the stores' sandboxes), so a red run does not say whether this
repository broke or the world moved.

## Goal

Every Linux job of every reusable workflow runs from this working tree. Each
run is:

- **local and isolated:** in containers, on a laptop or a CI runner, against a
  pinned fixture consumer;
- **sealed:** inside a network where every outside service is a local fake or
  a recorded, read-only copy;
- **checked:** each run ends in assertions on what the workflow did and on
  everything it tried to reach.

The run is the same on every machine: same inputs, same answers, no secrets,
and no push first.

## Out of scope

- **macOS jobs:** `build-ios`, iOS E2E, and `publish-store` with
  `macos-enabled`. No container runs Xcode. They stay on GitHub's macOS
  runners through `self-smoke.yml`, and this design says so in the docs
  instead of pretending.
- **The stores' wire protocols:** App Store Connect, Google Play and Huawei
  AppGallery. Every store call goes through one gate, `store_action`
  (`packages/app-tooling/fastlane/lanes/shared.rb:54`), and `DRY_RUN=1` returns
  canned data there. The lanes' arguments are already replayed against the
  real fastlane actions (`make test-fastlane`). The integration run drives the
  publish workflows in dry run, and a store host is a sink that records any
  request and refuses it: a call that escapes the gate fails the scenario.
  Faking the stores' APIs on the wire is a follow-up design of its own.
- **Network use inside a consumer's own `check:*` and `test:*` scripts.** The
  fixture consumer's scripts are what is exercised. Whatever they reach is held
  to the same seal.

## Design

### 1. A sealed network, and fakes behind the real host names

The workflows have no host overrides for GitHub, the stores, the Anthropic API,
release downloads or the npm registry (inventory of 2026-12-01). The only
overrides are `OPENAI_BASE_URL` and the OTA manifest URL. So isolation happens
at the network layer, and no workflow changes for it:

- **One network per run:** a Docker network created with `--internal`, so it
  has no route out.
- **Fakes answer to the real names:** each fake joins the network under the
  host names it stands in for, as Docker network aliases (`github.com`,
  `api.github.com`, `codeload.github.com`, `uploads.github.com`, and so on).
- **A test certificate authority** is made per run directory. It signs one
  server certificate whose subject alternative names (SANs) list every alias.
  Everything that verifies TLS trusts that authority:
  - the runner image's system store;
  - `NODE_EXTRA_CA_CERTS`;
  - `SSL_CERT_FILE` for Ruby and Go;
  - the Java truststore in the image.
- **A host nobody fakes resolves nowhere and routes nowhere.** The scenario
  fails naming it.

### 2. act runs inside the network too

act itself runs in a container on the sealed network, with the Docker socket
mounted, so:

- act's own fetches of `uses:` actions reach the fake GitHub;
- the job containers it starts join the same network;
- its artifact and cache servers are reachable at the act container's address.

The result is the same on macOS and Linux hosts.

### 3. The fake GitHub

The fake GitHub is a Node server. It holds state, and it serves four things:

- **git smart HTTP** (`git http-backend`) for bare repositories:
  - this working tree's snapshot, as `blinkbitcoin/shared-workflows`;
  - the fixture consumer;
  - a mirror of every action the workflows `uses:`, at the refs they name.
- **codeload tarballs** of those repositories. The consumer installs
  `@blinkbitcoin/app-tooling` from a codeload tarball of this repository
  (`packages/app-tooling/lib/pin.mjs:88`), so the snapshot's own package is
  what the consumer runs.
- **The REST and GraphQL calls the workflows make,** and only those:
  - git refs;
  - releases and their assets;
  - workflow runs, reruns, cancels and dispatches;
  - pull requests through `gh`'s GraphQL;
  - GitHub App installation tokens.
- **Read-only release downloads** (`/<owner>/<repo>/releases/download/...`),
  passed through to the package proxy: bundletool, Maestro, the mise tools and
  the CodeQL bundle are versioned files, not GitHub state.

A request no handler declares is answered `501`, logged, and fails the
scenario. `GET /__state` dumps the state after the run, for the assertions.

### 4. The package proxy: record once, then replay

Registries and release files are read-only, versioned inputs, so the run may
use them. It may not depend on reaching them. The package proxy is a
TLS-terminating proxy, aliased to the allowed package hosts:
- npm, rubygems, Maven Central, Google Maven, the Gradle hosts;
- the GitHub release-file hosts;
- the semgrep rule registry.

It has two modes:

- **Record:** it forwards to the real host, stores each answer under its URL,
  and logs it.
- **Replay** (the default): it answers only from the store. A miss is a `599`
  naming the URL and saying to run the scenario with `--record`.

A nightly run replays from a cache keyed by every lockfile and pin. It records
only when that key changes.

### 5. Other services

| Service | What stands in |
|---|---|
| AI (LLM) store notes and security review | The existing `packages/app-tooling/lib/openai-stub.mjs`, through `OPENAI_BASE_URL`, with the provider set to `openai`; `api.anthropic.com` and `api.openai.com` aliased to it as well |
| OTA | The real `deploy/ota` image (`expo-open-ota`), the first time anything runs it; publish and smoke against it |
| App Store Connect, Google Play, Google OAuth, Huawei AppGallery | Sinks that log and refuse (`403`) |

### 6. The fixture consumer

The template, pinned to a commit in `test/integration/consumer.json`. Each run
derives a consumer commit from it in which `@blinkbitcoin/app-tooling` is
pinned to the snapshot commit, through codeload, with its lockfile refreshed.
That refresh goes through the package proxy, so it replays too.

### 7. The snapshot

Each run commits the working tree, untracked files that are not ignored
included, onto a throwaway branch of a temporary clone, and runs from there.
So `job.workflow_sha` is a commit the fake GitHub serves, nothing is pushed,
and what runs is exactly what is on disk.

### 8. Scenarios and assertions

A scenario is a caller workflow plus expectations:
`test/integration/scenarios/<name>/caller.yml`, `event.json` and
`expect.json`. The caller works as `self-smoke-local.yml` does: `uses:` the
local reusable workflow, with fixed inputs.

After the run, `assert-run.mjs` compares `expect.json` with what happened:

- each job's result;
- the artifacts uploaded;
- the fake GitHub's state;
- the requests made: the counts to each fake and sink, and that none were
  denied or missed.

### 9. Where it runs

- **`make test-integration`,** with `SCENARIO=<name>` for one scenario.
- **`self-integration.yml`:** nightly and on dispatch, on an `ubuntu-latest`
  runner, which has KVM for the Android E2E scenario.
- **Not part of `make check`:** it needs Docker and minutes, not seconds.

`make test-smoke-local` stays until the `build-prepare` and `build-android`
scenarios have run green for two weeks. Then it is removed, together with its
docs.

## Risks to retire first (task 1 of the plan)

1. act in a container, with job containers on an internal network, its
   artifact server reachable, and `--network` honoured for every job.
2. `actions/checkout` and act's action fetch both cloning over HTTPS from a
   fake answering as `github.com`, trusting the test authority.
3. `job.workflow_repository` and `job.workflow_sha` filled by act from a local
   clone, as `self-smoke-local.yml` relies on today.

If any of the three fails, the fallback is to substitute the action at the
boundary:

- a local `actions/checkout` stand-in, mapped with `--local-repository` as the
  artifact actions are today;
- act on the host, with `--github-instance` pointing at the fake.

The spike records which path holds, in a decision record.
