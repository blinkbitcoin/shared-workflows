<!--
The PR title becomes the commit message on main (squash merge) and feeds
release-please, which cuts the tag consumers pin. Conventional Commits, closed
scope enum — see CONTRIBUTING.md.
-->

## What and why

<!-- One paragraph. Link the issue: Closes #123 -->

## How to verify

<!-- The commands a reviewer runs. `make check` is the baseline. -->

## Checklist

- [ ] PR title is a Conventional Commit with a valid scope (`actions app-tooling checks ci dependencies docs e2e lib native ota release self shard-runner story-contract test tooling web workflows`)
- [ ] `make check` passes locally
- [ ] Every behaviour this PR adds or changes is tested here, error paths and branches included (bats in `test/`, `node:test` for the packages under `packages/` and the Node scripts); the tests are named above
- [ ] Every script this PR adds or changes has its own test file (`test/<name>.bats` or `test/<name>.test.mjs`) that runs it and covers each exit path
- [ ] `docs/consumer-guide.md` updated — a new or renamed input, output, secret or env var is a contract change
- [ ] Every doc and diagram that shows what changed is updated in this PR (searched each changed name with and without `.yml`; mermaid, ASCII and SVG diagrams read)
- [ ] Breaking for a consumer on its next pin bump? Say so here and mark the commit `!`
- [ ] Version pins moved in `packages/app-tooling/versions.json` and regenerated (`node scripts/self/render-versions.mjs --write`), and any workflow default that mirrors one moved with it (`make check-version-pins`)
- [ ] No secret, token or consumer-specific value hardcoded; nothing new reads `${{ secrets.* }}` outside a declared `secrets:` input
