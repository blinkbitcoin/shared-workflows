# 0027. Integration runs are sealed by act inside an internal Docker network

- **Status:** Accepted
- **Date:** 2026-12-01

## Context

The isolated integration tests
([design](../superpowers/specs/2026-12-01-isolated-integration-tests-design.md))
rest on three things no test here had shown: act running in a container with
its job containers on an internal network and its artifact server reachable;
`actions/checkout` and act's own action fetch cloning over HTTPS from a fake
answering as `github.com`; and `job.workflow_repository` / `job.workflow_sha`
coming from a local clone. A spike on 2026-12-01 (act 0.2.99, Docker Desktop,
linux/arm64) ran a caller that calls a local reusable workflow: two jobs
checking out a fixture repository and the workflow repository, uploading an
artifact, a third job downloading it, all against a fake serving bare
repositories and mirrors of `actions/checkout` (`v7` and its v7.0.1 SHA),
`actions/upload-artifact@v4.6.2` and `actions/download-artifact@v4.3.0`.

## Decision

All three hold as designed; neither fallback (`--local-repository` stand-ins,
act on the host with `--github-instance`) is needed. Later tasks use exactly:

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

- **Images:** the runner image is
  `catthehacker/ubuntu@sha256:91d0b023de715ceed915c2a5db13508ad89d5549c5543cc73e1028a4e50f26a8`
  (`act-latest` that day: Ubuntu 26.04, Node 24.22.3, git 2.56.1) with the
  authority copied to `/usr/local/share/ca-certificates/<name>.crt`, then
  `update-ca-certificates`, and
  `ENV NODE_EXTRA_CA_CERTS=/usr/local/share/ca-certificates/<name>.crt SSL_CERT_FILE=/etc/ssl/certs/ca-certificates.crt`.
  The act image is that image plus the Linux act binary of the pinned version
  at `/usr/local/bin/act`, from the release's `act_Linux_<arch>.tar.gz`,
  checked against its `checksums.txt`. act (Go) and git trust the system
  store; Node does not, and fails with `SELF_SIGNED_CERT_IN_CHAIN` without
  `NODE_EXTRA_CA_CERTS`.
- **The authority** is made with the runner image's OpenSSL 3, so it is the
  same on every host (macOS's LibreSSL lacks the flags).
- **Workflow identity:** act 0.2.99 leaves `job.workflow_repository`,
  `job.workflow_sha` and `github.workflow_sha` empty, in called and top-level
  jobs alike. Every use in `.github/workflows` is a `repository:` or `ref:`
  input of `actions/checkout`, which falls back to `github.repository` and
  `github.sha`. act takes those from the snapshot clone: `origin`'s URL
  (`https://github.com/<owner>/<repository>`) and `HEAD`. So the snapshot's
  `origin` must be `https://github.com/blinkbitcoin/shared-workflows` and the
  fake must serve that clone. The `.workflows` checkout was the clone's `HEAD`.
- **No `--local-repository`, `--github-instance` or `--container-options`.**
  The real workflows' upload-artifact v7 and download-artifact v8 still need
  `smoke-local.sh`'s `--local-repository` substitution to v4, cloned from the
  mirror. `--container-architecture` follows `uname -m`, as there.

## Consequences

- A run took 22 seconds with the images built, actions re-cloned from the fake
  each time (act's action cache lives in the act container).
- `curl https://example.com` in a job fails with exit 6 (cannot resolve) in
  6 ms; `curl https://1.1.1.1` with exit 7 in 5 ms. Docker's resolver does not
  forward names from an internal network.
- `--container-daemon-socket -` is part of the seal: by default act mounts the
  Docker socket into every job, and a job could start a container outside the
  network.
- `actions/checkout@v7` calls the REST API: `GET /repos/{owner}/{repository}`
  for the default branch when no `ref` is given (a `501` fails the step after
  three tries, 27 seconds), and `GET /repos/{owner}/{repository}/hash-algorithm`
  (a `501` is tolerated). The fake declares both.
- act creates an `act-toolcache` volume, the same name every run uses;
  teardown removes it.
- `job.workflow_sha` read directly by a script is empty under act. None does
  today; a test should hold that.

## Alternatives

- **`--local-repository` stand-ins for `actions/checkout`:** not needed; the
  mirror served by the fake works for act and for the action.
- **act on the host with `--github-instance`:** not needed, and it would
  differ between macOS and Linux hosts.
