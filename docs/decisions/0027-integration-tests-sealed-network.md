# 0027. Integration runs are sealed by act inside an internal Docker network

- **Status:** Accepted
- **Date:** 2026-12-01

## Context

The isolated integration tests
([design](../superpowers/specs/2026-12-01-isolated-integration-tests-design.md))
rest on three unproven things: act in a container with its jobs on an internal
network and its artifact server reachable; act and `actions/checkout` cloning
over HTTPS from a fake `github.com`; and `job.workflow_repository` /
`job.workflow_sha` coming from a local clone. A spike (act 0.2.99, Docker
Desktop, linux/arm64) ran a local reusable workflow whose jobs checked out a
fixture repository and the workflow repository, and passed an artifact between
jobs, with mirrors of `actions/checkout` (`v7` and its v7.0.1 SHA),
`upload-artifact@v4.6.2` and `download-artifact@v4.3.0`. All three held, and
neither fallback is needed. The spike's code was thrown away; task 2 rebuilds
the authority, the fake and the two images from this record.

## Decision

```bash
docker network create --internal "$network"
docker run --rm --network "$network" -v /var/run/docker.sock:/var/run/docker.sock \
  -v "$snapshot:/work" -w /work -v "$artifacts:/artifacts" "$act_image" bash -c '
addr="$(hostname -i)"
exec act workflow_dispatch -W .github/workflows/<caller>.yml \
  -P ubuntu-latest=<runner image> --container-architecture linux/arm64 --pull=false --rm \
  --network <network> --container-daemon-socket - \
  --artifact-server-path /artifacts --artifact-server-addr "$addr" --artifact-server-port 34567 \
  --cache-server-addr "$addr" --cache-server-port 34568 \
  -s GITHUB_TOKEN=<any non-empty value>'
```

- **The authority,** made with the runner image's OpenSSL 3 (macOS's LibreSSL
  lacks these flags):
  `openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj "/CN=<name>" -keyout ca.key -out ca.crt -addext "basicConstraints=critical,CA:TRUE" -addext "keyUsage=critical,keyCertSign,cRLSign"`,
  then the server certificate:
  `openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj "/CN=github.com" -keyout server.key -out server.crt -CA ca.crt -CAkey ca.key -addext "subjectAltName=DNS:github.com,DNS:api.github.com,DNS:codeload.github.com" -addext "extendedKeyUsage=serverAuth" -addext "basicConstraints=CA:FALSE"`.
- **The fake** is a Node HTTPS server on 443, in the runner image, joined to the
  network with `--network-alias` for each of those three names. It runs as the
  host user (`--user "$(id -u):$(id -g)"`), or git refuses the bind-mounted
  repositories as unsafe. Git smart HTTP is `git http-backend` with
  `GIT_PROJECT_ROOT`, `GIT_HTTP_EXPORT_ALL=1`, `PATH_INFO` mapped to
  `/<owner>/<repository>.git/...` (with or without `.git` in the request) and
  the `Git-Protocol` header passed as `GIT_PROTOCOL`. `GET
  api.github.com/repos/{owner}/{repository}` answers
  `{"full_name": ..., "default_branch": ...}` from the bare repository's
  `HEAD`; anything else is `501`.
- **The runner image** is
  `catthehacker/ubuntu@sha256:91d0b023de715ceed915c2a5db13508ad89d5549c5543cc73e1028a4e50f26a8`
  (`act-latest` on 2026-12-01: Ubuntu 26.04.1, Node 24.22.3, git 2.56.1) plus
  the authority at `/usr/local/share/ca-certificates/<name>.crt`,
  `update-ca-certificates`, and `ENV NODE_EXTRA_CA_CERTS=<that path>
  SSL_CERT_FILE=/etc/ssl/certs/ca-certificates.crt`. act and git trust the
  system store; Node fails with `SELF_SIGNED_CERT_IN_CHAIN` without
  `NODE_EXTRA_CA_CERTS`. Java reads neither, and a job's JDK comes at job
  time (mise's java, `actions/setup-java`) with its own `cacerts`, so the
  image also builds a PKCS12 truststore of the system authorities and the
  test one (`/etc/integration/java-truststore.p12`, with a JRE it purges
  after) and sets `JAVA_TOOL_OPTIONS` to name it: every JVM reads that
  variable and passes it on, Gradle's wrapper, client and daemon included,
  where Gradle otherwise fails with `PKIX path building failed`. It adds the
  GitHub CLI too (`integration.gh` in
  `versions.json`, checked against the SHA-256 pinned there, per
  architecture, not against a checksums file from the same release), which
  GitHub's ubuntu runners ship and the catthehacker image does not.
- **The Android SDK** is part of GitHub's ubuntu runner image, not a job's
  download, so a scenario that needs it (`"needs": ["android-sdk"]`) gets one
  the same way the actions are mirrored: provisioned once outside the seal,
  into `~/.cache/shared-workflows-integration/android-sdk`, by the script the
  local smoke used (`scripts/lib/android-sdk.sh`, which asks for the licences;
  `INTEGRATION_ACCEPT_ANDROID_LICENSES=1` agrees), and mounted into every job
  at `ANDROID_HOME=/opt/android-sdk`. A replay reads it from disk and never
  fetches it. Such a scenario runs `linux/amd64` (Google's Linux build-tools
  and NDK are x86-64 only) on a runner image built for it, unless its
  `"platform"` says otherwise; one run takes one platform, since act shares one
  `act-toolcache` volume across a run's jobs.
- **The amd64 runner image has a base of its own.** On an arm64 Mac an amd64
  cell runs under OrbStack's (or Docker Desktop's) Rosetta, which answers the
  `openat2` system call with `ENOSYS`, and Ubuntu 26.04's GNU tar
  (1.35+dfsg-4ubuntu0.4) opens every file it extracts with it and has no
  fallback: each extraction fails with "Cannot open: Function not
  implemented", the image's own `gh` install first, then every step that
  unpacks an archive. So `build-images.sh PLATFORM` builds a `linux/amd64`
  runner on `integration.runnerImageAmd64`, the amd64 manifest of
  `catthehacker/ubuntu:act-24.04` (Ubuntu 24.04, whose tar does not use
  `openat2`), and every other runner, the default set's arm64 one and a
  native amd64 host's, stays on `integration.runnerImage` (26.04). Revisit
  when Rosetta implements `openat2`, or Ubuntu's tar falls back on `ENOSYS`:
  then `runnerImageAmd64` goes and one base serves both platforms.
  **The act image** adds the release's
  `act_Linux_<arch>.tar.gz` binary, checked against the SHA-256 pinned in
  `integration.actSha256`, at `/usr/local/bin/act`.
- **Workflow identity:** act 0.2.99 leaves `job.workflow_repository`,
  `job.workflow_sha` and `github.workflow_sha` empty. Every use in
  `.github/workflows` is a `repository:` or `ref:` input of `actions/checkout`,
  which falls back to `github.repository` and `github.sha`; act reads those
  from the snapshot's `origin` URL and `HEAD`. So the snapshot's `origin` is
  `https://github.com/blinkbitcoin/shared-workflows` and the fake serves it.
- **Artifact actions v7 and v8 are not proven.** The real workflows name
  upload-artifact v7 and download-artifact v8, which act's artifact server
  rejects; the `--local-repository` substitution to v4 the act smoke test made is still
  required (that smoke test, `smoke-local.sh`, was retired on 2026-12-03; see the note at the end). Every mirror carries whatever refs the workflows name.
  `--container-architecture` follows `uname -m`, as there.

## Consequences

- A run took 22 seconds with the images built; act re-clones actions from the
  fake each run, its cache being inside the act container.
- `curl https://example.com` in a job fails with exit 6 (cannot resolve) in
  6 ms; `curl https://1.1.1.1` with exit 7 in 5 ms.
- `--container-daemon-socket -` is part of the seal: by default act mounts the
  Docker socket into every job, which could start a container off the network.
- **What the resolver sink logs.** Every name a job resolves that no fake
  answers as (a fake's Docker network alias resolves to the fake) is
  answered with the sink's address and logged, and checked against the
  scenario's `sink-allowed`: reaching an unexpected name on any port fails
  the scenario at its lookup. A connection to the sink on TCP 80 or 443 is
  logged again with its `Host` or TLS server name. Not logged: a connection
  to a literal address, a host in `sink-allowed` or a fake's host reached on
  a port nothing serves there, and UDP other than DNS. That is accepted: the
  internal network refuses each at once, and a job that tolerated the refusal
  would also have had to avoid the lookup the sink logs. Listening on every
  other TCP port would have added only the port of an allowed host, for
  65,533 sockets a cell (about 300 MB and a raised open-file limit, against a
  7.5 GiB cell), so it was not done.
- `actions/checkout@v7` with no `ref` asks for the default branch; a `501`
  failed the step after three tries and 27 seconds. Its
  `GET /repos/{owner}/{repository}/hash-algorithm` gets a tolerated `501`;
  the fake GitHub of task 6 answers it instead, `{"hash_algorithm": "sha1"}`
  from the bare repository, which `actions/checkout` v7.0.1 takes, so no
  request of a checkout is undeclared. act's go-git clones the shallow action
  mirrors, sha pins under `refs/pins/`, tags and branches alike.
- The fake GitHub requires credentials where GitHub does: a push
  (`info/refs?service=git-receive-pack` and `git-receive-pack`) without an
  `Authorization` header holding a token is a `401` with a
  `WWW-Authenticate: Basic` challenge, and an API write (`POST`, `PATCH`,
  `PUT`, `DELETE`, GraphQL included) a `401 Requires authentication`. The
  receive-pack and the API write are logged as `denied`, which fails the
  scenario; the `info/refs` challenge is logged as `challenged`, which does
  not, because git with credentials in the URL or a helper asks anonymously
  first and answers the challenge, and git with none fails the push itself.
  Reads stay anonymous, as for a public repository. Before this, an anonymous
  push or write succeeded, so a checkout that dropped its persisted
  credentials, or a step without `GH_TOKEN` calling the API through curl or
  octokit, passed here and failed on GitHub.
- The fake GitHub judges a write by what its token may do, as GitHub does.
  act gives every job the one token, `GITHUB_TOKEN=integration-fake-token`,
  so which token was sent says nothing; which job sent it does. Before act
  starts, run.sh has the permissions resolver
  (`scripts/integration/permissions.mjs --caller <the caller copy>
  --repository blinkbitcoin/shared-workflows=<the cell's clone> --default
  read`) work out each job's `GITHUB_TOKEN` permissions from the caller and
  the workflows it calls, into the cell's `fakes/permissions.json`; a called
  job asking for more than its caller grants is a run GitHub never starts,
  so the scenario fails naming it and act does not run. While act runs,
  run.sh polls the containers on the cell's network from the host (the fake
  never gets the Docker socket) into `fakes/job-addresses`, `ADDRESS NAME`
  lines and `ADDRESS -` for a container that left. act 0.2.99 names a job's
  container `createContainerName("act", <the job's name in act's log>)`
  (dashes for every other character, cut to 63, then the SHA-256 of the
  whole: checked against a real run's containers), so the fake hashes each
  job of `permissions.json` the same way and reads a request's source
  address as its job. Each write route names the permission it needs, from
  GitHub's "Permissions required for GitHub Apps": `contents` for releases,
  assets, refs, trees, commits and a push; `pull-requests` for pull requests
  and the `PullRequestUpdate` mutation; `issues` or `pull-requests` for a
  label; `actions` for dispatches, cancels and reruns; `security-events` for
  SARIF, code-scanning reports and CodeQL databases. A push that adds or
  changes a file under `.github/workflows/` also needs `workflows`, which a
  `GITHUB_TOKEN` never has: GitHub refuses it, and the fake puts the refs back
  and refuses it too. A write its job may not make is GitHub's
  `403 Resource not accessible by integration`, logged as `forbidden` with
  the job, which fails the scenario unless its `expect.json` expects the
  count (`build-prepare-read-only` does: the v0.6.0 break, a caller granting
  `contents: read` to build-prepare's tag reservation). The App installation
  token the fake mints for `create-github-app-token` is judged by the App's
  permissions instead: the seed's `app.permissions` (every one when absent),
  narrowed to the `permissions` its token request asks for, a request beyond
  the App's being GitHub's 422. An address no container was recorded at
  after a 15 s wait, or an `act-` container of no job the resolver named, may
  be a job's, so its writes are forbidden; the loopback (the run reading
  `/__state` through `docker exec`) and the other containers (act's own, the
  fakes) are not jobs, and their writes pass, logged as `unattributed`. The
  setup cell's fake judges nothing: no job runs there. A matrix job's name in
  act's log carries its matrix values, which the resolver must give the same
  way, or its writes are forbidden.
- The fake GitHub keeps GitHub's rules where a workflow could rely on them
  and break there. An owner and a repository name are taken in any case, as
  GitHub takes them: the repository is resolved once, to its directory and
  its canonical name, wherever a request names it (git, codeload, release
  downloads, REST paths, uploads, GraphQL variables, a seed), so state is
  found whatever the spelling and answers name the repository as created. A
  draft release names `untagged-<hash>` in its `html_url` and
  `browser_download_url` until it is published, and holds no tag: two drafts
  may name one, and publishing the second after the first is GitHub's `422
  already_exists` (a draft on a published release's tag is refused too, the
  conservative reading; not confirmed against GitHub). A dispatch is refused
  with GitHub's `422` for an input the workflow's `workflow_dispatch` does
  not declare at that ref, or a required one without a default left out; the
  inputs are read in block form without a YAML library, and a flow-form
  `inputs` fails the request loudly rather than being misjudged.
- act creates an `act-toolcache` volume under that fixed name; teardown
  removes it. A script reading `job.workflow_sha` itself would get it empty
  under act; none does, and a test should hold that.
- A job with `services:` cannot be sealed: act 0.2.99 ignores `--network`
  for it and creates `<job>-<id>-network`, an ordinary bridge with a route
  out, so `scripts/integration/run.sh` refuses a caller, or a workflow it
  calls locally, that declares one (no workflow here does), and a call in the
  remote form, which act would fetch and run without that check.
- Recording the package registries needs a route out, so `--record` (and
  `--record-missing`, which asks only for what the store lacks) gives
  the package proxy alone a second, ordinary bridge network for the run,
  removed with it; a replay has none. A local replay that lacks a download
  is followed by a `--record-missing` run of the scenarios that lacked it
  (`run-or-record.sh`), so a stale recording never fails one; on GitHub it
  fails, since the replay there is what proves a store. The proxy resolves upstream names
  through a public resolver (`1.1.1.1` by default), never Docker's, which
  would answer its own aliases with itself. It asks for every body with
  `Accept-Encoding: identity`, so one entry answers every client whatever
  encodings it accepts, and an answer it reorders (an osv.dev querybatch)
  can be parsed as it came.
- The AI provider and the app stores are answered by two more fakes of the
  same shape as the fake GitHub: `llm-stub.mjs` (a fixed answer that passes
  the security review and the store notes validators) and `stores-sink.mjs`
  (every request refused with 403 and logged, so any store request fails the
  scenario naming the host). The Huawei AppGallery plugin
  (fastlane-plugin-huawei_appgallery_connect 1.1.3) uses the single fixed host
  `connect-api.cloud.huawei.com`; upload targets come back from the API at run
  time, so behind a 403 they are never reached.
- The OTA command-line tool, eoas (3.2.8, the `ota-cli-version` default), sends
  to the app's `updates.url` minus a trailing `/manifest`, or to `--serverUrl`
  when given. A local server is therefore reached with no change to
  `publish-ota.yml`: the scenario's `environment-variables` set `updates.url`.
- **The OTA server is a fake, `fake-ota.mjs`, not the real image.** The xprem
  server (`ghcr.io/mercuretechnologies/xprem`) cannot run sealed: its stateless
  mode asks `api.expo.dev` to authenticate every publish and to map every
  manifest's channel, and its database mode needs Postgres and a token made
  through its dashboard before each run. The fake answers what eoas 3.2.8 and
  the smoke check use (request an upload, upload, mark uploaded, the manifest)
  as `updates.integration.test` in every scenario cell, and its state is
  asserted as the `ota` section; the `publish-ota` scenario publishes both
  platforms through it against a real fingerprint baseline. The real image is
  proven by `deploy/ota`, outside the harness.
- A change the fixture template needs to take this tooling is a local patch,
  `test/integration/consumer-migrations/*.patch`, applied with
  `git apply --index` before the pin, until the template's `main` carries it;
  the patch is then deleted. There are none since the template's `main` moved to
  Expo SDK 58 and v0.35.0 (2026-12-30).
- What runs can reach at once is locked, with one helper,
  `scripts/lib/lock.sh`: the run lock (one run per machine, from any checkout, refused at once:
  runs share the act caches, the job container names, the test authority and
  the act-toolcache volume),
  and the action mirrors and the template's mirror in the cache every checkout
  shares (waited for, up to `WORKFLOWS_INTEGRATION_MIRROR_LOCK_WAIT` seconds).
  A lock is a file whose pid is linked into place whole, and a stale one (its
  pid gone) is cleared by the one process that makes
  `<lock>.takeover-<dead pid>`, only while it still holds that pid, so two
  runs starting after a crash never both take it.

## Alternatives

- **act fetching each action from the mirror the fake serves:** it works, but
  not in parallel. act 0.2.99's go-git fetch writes a branch of its own into
  the action cache on every fetch, the ref file opened truncated before it is
  written, while it lists every ref of the repository; two jobs of one act
  process fetching one action at once let one read the other's ref empty
  ("ref file is empty") and run without the action. The run instead hands act
  every `owner/repository@ref` of `actions.txt` as a checkout of its commit
  (`--local-repository`), so the fetch is never made. act keeps those
  checkouts in a map its jobs share without a lock (nektos/act#6055), so a
  scenario's jobs run one at a time (`--concurrent-jobs 1`). The mirror still serves
  the jobs' own clones (`actions/checkout` of the snapshot and the consumer).
- **act on the host with `--github-instance`:** not needed, and it would
  differ between macOS and Linux hosts.

## Note, 2026-12-03: the act smoke test is retired

The act smoke test (`scripts/self/smoke-local.sh`, `self-smoke-local.yml`) was
planned to retire 14 days after the first green nightly. The user decided on
2026-12-03 to retire it at once: a local test must not depend on GitHub, and it
needed the branch pushed and a GitHub token. `make test-smoke-local` and
`make test-smoke-local-android` keep their names and now run the
`build-prepare` and `publish-internal` scenarios of this harness. The text
above is the history it was decided in and stays as written.

## Note, 2026-12-29: how the authority is made

The authority and server certificate commands under Decision are replaced by
`scripts/integration/test-ca.sh`. It makes both on the host, with only the
commands LibreSSL and OpenSSL 3 share, valid 30 days, and keeps them in the
user's cache from one run to the next.
