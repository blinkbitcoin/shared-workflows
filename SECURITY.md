# Security policy

## Reporting a vulnerability

Report privately. Do **not** open a public issue, and do not describe the
problem in a pull request.

- Preferred: GitHub → **Security** → **Report a vulnerability** (private
  security advisory) on this repository.
- Email: `security@blink.sv`.

Include the workflow, action or script involved, the commit you pin (its SHA
and `# vX.Y.Z`), and the smallest caller that reproduces it. Expect an
acknowledgement within a few working days. Please give us a reasonable window
to ship a fix in a release and for apps to take its pin bump before disclosing
publicly.

This repository is CI machinery, so the interesting class of bug is one that
lets a pull request influence what a consumer's job executes or what it can
read. Say so explicitly if that is what you have found.

## Supported versions

Only `main` and the latest release (the commit `v0` points at) are supported. An
older release gets no backported fixes — a consumer is expected to move its pin
forward, which its Dependabot proposes.

## Threat model

- **Callers are trusted; PR content is not.** Anything a contributor controls —
  a PR title, a branch name, a commit message, a changed path — is treated as
  data: it is read from the environment and piped to the tool that parses it,
  never interpolated into a shell string or a `run:` block. See the header of
  `scripts/checks/commits.sh` for the worked example.
- **`pull_request_target` is not used**, and no workflow here checks out a
  fork's head with a privileged token.
- **Permissions start at `contents: read`.** A job that needs more declares the
  extra scope and re-declares `contents: read`, because a job-level
  `permissions:` block replaces the top-level one instead of extending it. The
  one exception is `build-prepare.yml`, which has no `permissions:` block and
  takes the caller's grant.
- **Where the signing keys are, third-party actions are pinned by commit
  SHA.** `build-ios.yml`, `build-android.yml`, `publish-store.yml` and the
  `setup` and `native-key` composite actions they call pin every third-party
  `uses:` to a full 40-character commit SHA with its release beside it, so no
  one else can change the code that runs beside the keys between two runs;
  `test/workflow-shape.bats` fails on a tag pin there. Everywhere else a
  third-party action is pinned to a major tag. That is a deliberate trade: a
  major tag still moves under us, so the mitigation is that the set is small,
  first-party or well-known, and reviewed on every bump (`.github/zizmor.yml`
  says why). Dependabot moves both kinds as a group, a SHA together with its
  `# vX.Y.Z` comment, the composite actions included. A consumer pins this
  repository by commit SHA (the contract refuses a tag), which fixes the action
  set too.
- **The `.workflows/` self-checkout must resolve to this repository.** Every job
  checks itself out via `job.workflow_repository` / `job.workflow_sha`; a
  regression there would run someone else's scripts under the consumer's token,
  which is why `test/workflow-shape.bats` asserts the pattern.

## Secrets policy

- **Nothing secret goes in the repository.** No token, keystore, service
  account or store credential is committed, and the bats fixtures use obvious
  dummies.
- **Secrets are declared, never inherited implicitly.** A reusable workflow
  lists what it needs under `secrets:`; consumers pass exactly that. Most of
  the family runs on `github.token` alone.
- **Secrets stay out of logs and outputs.** Decoded signing material is written
  to a runner-temp path and removed; a workflow output must never carry a
  secret, since outputs are readable by the calling workflow's whole graph.
- If a secret is exposed, treat it as compromised: rotate first, then clean up
  history.

Dependency exposure on the consumer side is watched by `check.yml`'s audit
step. This repository's own dependencies are the actions pinned in
`.github/workflows/` and `.github/actions/`, which Dependabot watches
(`.github/dependabot.yml`), and the pinned tools in
`packages/app-tooling/versions.json`, which no bot proposes updates for: a tool
is bumped there by hand, `scripts/lib/versions.sh` and the `[tools]` block of
`.mise.toml` are generated from it, and `make check-version-pins` and
`make check-tool-versions` hold the copies and the installed tools to it.
