#!/usr/bin/env bash
# The fixture consumer: the template at test/integration/consumer.json's
# commit, with @blinkbitcoin/app-tooling pinned to the snapshot, for the fake
# GitHub to serve (docs/decisions/0027).
#
# Usage: consumer.sh CACHE_DIR REPOS_DIR SNAPSHOT_SHA
#
# Writes REPOS_DIR/<repository>.git, a bare repository whose main (and HEAD) is
# one commit on consumer.json's sha, and prints that commit. In it, every call
# of a shared workflow names SNAPSHOT_SHA, with the snapshot's release version
# beside it (`# vX.Y.Z`, from its .release-please-manifest.json); then the
# package's own pin program, packages/app-tooling/bin/fix-tooling-pin.mjs, takes
# the pin from those calls: it points package.json at SNAPSHOT_SHA, runs
# `pnpm install` to refresh pnpm-lock.yaml and `pnpm exec sync-tooling`. The
# same inputs always give the same commit.
#
# The template is fetched, whole, from the real GitHub (WORKFLOWS_INTEGRATION_UPSTREAM,
# for the tests) into CACHE_DIR/<repository>.git, under refs/pins/<sha>, only
# when the cache does not hold it: plain https, no token.
#
# The pin program reaches the package registry and codeload.github.com, which
# inside a run are the package proxy and the fake GitHub, so it runs in the
# runner image (which trusts the test authority) on the run's network, with
# those hosts mapped to their addresses. The run gives it, in the environment:
#   WORKFLOWS_INTEGRATION_NETWORK         the run's internal network
#   WORKFLOWS_INTEGRATION_RUNNER_IMAGE    the runner image (build-images.sh)
#   WORKFLOWS_INTEGRATION_PROXY_ADDRESS   the package proxy's address on it
#   WORKFLOWS_INTEGRATION_GITHUB_ADDRESS  the fake GitHub's address on it
#   WORKFLOWS_INTEGRATION_PROXY_LOG       the package proxy's request log, named
#                                         when the lockfile refresh fails
# WORKFLOWS_INTEGRATION_CONSUMER names another consumer.json (the tests').
#
# Before the pin, every *.patch in test/integration/consumer-migrations/ (or
# WORKFLOWS_INTEGRATION_MIGRATIONS, for the tests) is applied to the template,
# in name order, with `git apply --index`: the changes the template needs to
# take this repository's app-tooling, until its own main carries them. A plain
# apply needs no committer identity, and the index holds the change for the
# `add -A` that follows. A patch that does not apply fails with exit 2, naming
# it; no patches means no change.
#
# Prints only the commit on stdout, so a caller reads it with $(...); the pin
# program's output goes to stderr. It opens no log group of its own.
set -euo pipefail
source "$(dirname "$0")/../lib/common.sh"

usage="usage: consumer.sh CACHE_DIR REPOS_DIR SNAPSHOT_SHA"
if [ "$#" -ne 3 ] || ! [[ "$3" =~ ^[0-9a-f]{40}$ ]]; then
  printf '::error::%s\n' "$usage" >&2
  exit 2
fi
cache="$1"
repos="$2"
snapshot="$3"
require_env WORKFLOWS_INTEGRATION_NETWORK:"the run's internal network" \
  WORKFLOWS_INTEGRATION_RUNNER_IMAGE:"the runner image build-images.sh prints" \
  WORKFLOWS_INTEGRATION_PROXY_ADDRESS:"the package proxy's address on the network" \
  WORKFLOWS_INTEGRATION_GITHUB_ADDRESS:"the fake GitHub's address on the network" \
  WORKFLOWS_INTEGRATION_PROXY_LOG:"the package proxy's request log"
require_cmd git yq docker sed

root="$(cd "$(dirname "$0")/../.." && pwd)"
consumer_json="${WORKFLOWS_INTEGRATION_CONSUMER:-$root/test/integration/consumer.json}"
upstream="${WORKFLOWS_INTEGRATION_UPSTREAM:-https://github.com}"

repository="$(yq -p json -o json -r '.repository // ""' "$consumer_json")" || die "could not read $consumer_json"
sha="$(yq -p json -o json -r '.sha // ""' "$consumer_json")" || die "could not read $consumer_json"
[[ "$repository" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]] || die "$consumer_json: repository is not owner/name: $repository"
[[ "$sha" =~ ^[0-9a-f]{40}$ ]] || die "$consumer_json: sha is not a 40-character commit: $sha"

snapshot_repository="$repos/blinkbitcoin/shared-workflows.git"
manifest="$(git -C "$snapshot_repository" show "$snapshot:.release-please-manifest.json" 2> /dev/null)" ||
  die "the snapshot $snapshot_repository holds no commit $snapshot with a .release-please-manifest.json"
version="$(yq -p json -o json -r '."." // ""' <<< "$manifest")" || die "could not read the snapshot's .release-please-manifest.json"
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || die "the snapshot's .release-please-manifest.json gives no release version: $version"

mirror="$cache/$repository.git"
if [ ! -d "$mirror" ]; then
  mkdir -p "${mirror%/*}"
  git init -q --bare --initial-branch=main "$mirror" || die "could not create $mirror"
fi
if [ -z "$(git -C "$mirror" for-each-ref --format='%(refname)' "refs/pins/$sha")" ]; then
  log "consumer: fetching $repository at $sha"
  git -C "$mirror" fetch -q --no-tags "$upstream/$repository" "+$sha:refs/pins/$sha" ||
    die "could not fetch $repository at $sha from $upstream/$repository"
fi

scratch="$(mktemp -d "${TMPDIR:-/tmp}/consumer.XXXXXX")"
trap 'rm -rf "$scratch"' EXIT
work="$scratch/work"
git init -q --initial-branch=main "$work" || die "could not create $work"
git -C "$work" fetch -q --no-tags "$mirror" "refs/pins/$sha" || die "could not read $sha from $mirror"
git -C "$work" checkout -q -B main "$sha" || die "could not check out $sha in $work"

migrations="${WORKFLOWS_INTEGRATION_MIGRATIONS:-$root/test/integration/consumer-migrations}"
# Listed into a variable first: a failure inside `< <(...)` would not stop the loop.
patches="$(find "$migrations" -maxdepth 1 -name '*.patch' -type f 2> /dev/null | env LC_ALL=C sort)" || die "could not list $migrations"
while IFS= read -r patch; do
  [ -n "$patch" ] || continue
  log "consumer: applying ${patch##*/}"
  if ! git -C "$work" apply --index "$patch" >&2; then
    printf '::error::the migration %s does not apply to %s at %s; regenerate it or delete it once the template carries it\n' "$patch" "$repository" "$sha" >&2
    exit 2
  fi
done <<< "$patches"

# Every call of a shared workflow, at the snapshot.
callers=""
for file in "$work"/.github/workflows/*.yml "$work"/.github/workflows/*.yaml; do
  [ -f "$file" ] || continue
  grep -Eq 'uses:[[:space:]]*blinkbitcoin/shared-workflows/\.github/workflows/' "$file" || continue
  sed -E "s|(uses:[[:space:]]*blinkbitcoin/shared-workflows/\.github/workflows/[A-Za-z0-9_.-]+)@[^[:space:]]+([[:space:]]+#.*)?\$|\1@$snapshot # v$version|" \
    "$file" > "$scratch/caller" || die "could not pin $file"
  cat "$scratch/caller" > "$file"
  callers="$callers ${file#"$work"/}"
done
[ -n "$callers" ] || die "$repository at $sha calls no shared workflow, so there is nothing to pin to the snapshot"

# corepack enable installs its shims into $HOME/bin, which must exist.
mkdir -p "$scratch/home/bin"
log "consumer: pinning @blinkbitcoin/app-tooling to $snapshot in$callers"
if ! docker run --rm --network "$WORKFLOWS_INTEGRATION_NETWORK" \
  --user "$(id -u):$(id -g)" \
  --add-host "registry.npmjs.org:$WORKFLOWS_INTEGRATION_PROXY_ADDRESS" \
  --add-host "github.com:$WORKFLOWS_INTEGRATION_GITHUB_ADDRESS" \
  --add-host "codeload.github.com:$WORKFLOWS_INTEGRATION_GITHUB_ADDRESS" \
  -v "$root:$root:ro" -v "$scratch:$scratch" \
  -e "HOME=$scratch/home" -e COREPACK_ENABLE_DOWNLOAD_PROMPT=0 \
  -w "$work" \
  "$WORKFLOWS_INTEGRATION_RUNNER_IMAGE" \
  bash -c 'corepack enable --install-directory "$HOME/bin" && PATH="$HOME/bin:$PATH" && exec node "$0" --root "$1"' \
  "$root/packages/app-tooling/bin/fix-tooling-pin.mjs" "$work" >&2; then
  die "the pin program could not refresh pnpm-lock.yaml at $snapshot - see its output above, and the package proxy's log $WORKFLOWS_INTEGRATION_PROXY_LOG for a request it missed or refused"
fi

export GIT_AUTHOR_NAME="integration consumer" GIT_AUTHOR_EMAIL="integration@example.invalid"
export GIT_COMMITTER_NAME="$GIT_AUTHOR_NAME" GIT_COMMITTER_EMAIL="$GIT_AUTHOR_EMAIL"
export GIT_AUTHOR_DATE="2000-01-01T00:00:00Z" GIT_COMMITTER_DATE="2000-01-01T00:00:00Z"
git -C "$work" add -A || die "could not stage the pinned consumer"
git -C "$work" commit -q --no-verify --no-gpg-sign -m "test: pin @blinkbitcoin/app-tooling to the snapshot $snapshot" ||
  die "could not commit the pinned consumer"

target="$repos/$repository.git"
rm -rf "$target"
mkdir -p "${target%/*}"
git init -q --bare --initial-branch=main "$target" || die "could not create $target"
git -C "$work" push -q --no-verify "$target" main:refs/heads/main || die "could not push the consumer into $target"
git -C "$work" rev-parse HEAD
