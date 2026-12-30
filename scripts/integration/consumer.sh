#!/usr/bin/env bash
# The fixture consumer: the template at test/integration/consumer.json's
# commit, with @blinkbitcoin/app-tooling pinned to the snapshot, for the fake
# GitHub to serve (docs/decisions/0027).
#
# Usage: consumer.sh CACHE_DIR REPOS_DIR SNAPSHOT_SHA
#
# Writes REPOS_DIR/<repository>.git, a bare repository whose main (and HEAD) is
# one commit on consumer.json's sha, with the template's tags that sha contains
# (so the version resolves as on the real template), and prints that commit. In it, every call
# of a shared workflow names SNAPSHOT_SHA, with the snapshot's release version
# beside it (`# vX.Y.Z`, from its .release-please-manifest.json); then the
# package's own pin program, packages/app-tooling/dist/bin/fix-tooling-pin.mjs, takes
# the pin from those calls: it points package.json at SNAPSHOT_SHA, runs
# `pnpm install` to refresh pnpm-lock.yaml and `pnpm exec sync-tooling`. The
# same inputs always give the same commit.
#
# The template is fetched, whole, from the real GitHub (WORKFLOWS_INTEGRATION_UPSTREAM,
# for the tests) into CACHE_DIR/<repository>.git, under refs/pins/<sha>, with
# its tags, only when the cache does not hold it (or holds it without its tags,
# from before they were fetched): plain https, no token. CACHE_DIR is shared by
# every checkout and worktree on the machine, so the mirror is created and
# fetched into only under its lock, CACHE_DIR/<repository>.git.lock
# (scripts/lib/lock.sh): a run that finds it held says so and waits, a stale
# one (its pid gone) is cleared, and one still held, or still being cleared,
# after WORKFLOWS_INTEGRATION_MIRROR_LOCK_WAIT seconds (default 600) fails
# with exit 1, naming it and its fix.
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
# WORKFLOWS_INTEGRATION_FETCH_TIMEOUT, milliseconds, replaces pnpm's own
# request timeout in the pin step (PNPM_CONFIG_FETCH_TIMEOUT and the npm
# spelling): a recording sets it, since it fetches over the machine's own
# connection, where a large package outlasts the 60 seconds pnpm allows.
#
# Before the pin, every *.patch in test/integration/consumer-migrations/ (or
# WORKFLOWS_INTEGRATION_MIGRATIONS, for the tests) is applied to the template,
# in name order, with `git apply --index`: the changes the template needs to
# take this repository's app-tooling, until its own main carries them. A plain
# apply needs no committer identity, and the index holds the change for the
# `add -A` that follows. A patch that does not apply fails with exit 2, naming
# it; no patches means no change.
#
# The pin takes minutes (pnpm installs the template's every package through the
# proxy), so its result is kept in CACHE_DIR/pinned/<key>, a bare repository
# whose main is the pinned commit, and the snapshot it was pinned to in a file
# beside it. The key is a hash of everything the pin reads: the template's
# repository and sha, every patch's name and content, the snapshot's release
# version and its packages/app-tooling tree, this checkout's packages/app-tooling
# as it is on disk (the pin program runs from it), and the runner image's tag
# (which names its content). The snapshot commit is not in it: the snapshot is
# the whole working tree, so any edit moves it while the pin's inputs stay. A
# hit pushes the kept commit with that one commit swapped: every file naming the
# kept snapshot names this one, and pnpm-lock.yaml's integrity for the
# snapshot's tarball is the hash of the tarball the fake GitHub serves for it
# now (one request, in the runner image). The commit is then the one a full pin
# gives. An entry is written under a temporary name and renamed when whole, so a
# partial one is never read; one without its snapshot file or commit is a miss.
# It is written under its own lock, <entry>.lock (scripts/lib/lock.sh), with the
# old entry renamed aside first, since two runs of one key may finish together.
# WORKFLOWS_INTEGRATION_CONSUMER_REFRESH, set non-empty, pins again regardless
# and replaces the entry (for a --record run, whose pin must reach the network).
#
# Each caller's `uses:` of a shared workflow is pinned whether it is plain,
# "double-quoted" or 'single-quoted', and keeps its quotes.
#
# Exits 1 when a step fails: the pin program (the lockfile refresh), a fetch,
# the tarball the fake GitHub serves. Exits 2 when the setup is wrong rather
# than the step: the usage, a migration, and docker itself - docker exiting 125
# (it could not create or start the container: Docker not running, the image
# or the network missing) or 126 and 127 (the image could not run the step's
# command) is named as that, with its fix, and never as the step failing.
#
# Prints only the commit on stdout, so a caller reads it with $(...); the pin
# program's output goes to stderr. It opens no log group of its own.
set -euo pipefail
source "$(dirname "$0")/../lib/common.sh"
source "$(dirname "$0")/../lib/lock.sh"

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
export WORKFLOWS_INTEGRATION_MIRROR_LOCK_WAIT="${WORKFLOWS_INTEGRATION_MIRROR_LOCK_WAIT:-600}"
require_uint WORKFLOWS_INTEGRATION_MIRROR_LOCK_WAIT:"seconds to wait for another run's lock on the template's mirror"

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

scratch=""
# shellcheck disable=SC2329  # invoked by the EXIT trap below
cleanup() {
  lock_release_all
  [ -z "$scratch" ] || rm -rf "$scratch"
}
at_exit cleanup

# The template's mirror is shared by every checkout and worktree on the
# machine, so it is created and fetched into only under its lock,
# <mirror>.lock (scripts/lib/lock.sh), as mirror-actions.sh's mirrors are.
mirror="$cache/$repository.git"
mirror_lock="$mirror.lock"
lock_status=0
lock_acquire "$mirror_lock" "$WORKFLOWS_INTEGRATION_MIRROR_LOCK_WAIT" consumer || lock_status=$?
case "$lock_status" in
  0) ;;
  1) die "the template's mirror lock $mirror_lock is still held by pid $lock_holder after ${WORKFLOWS_INTEGRATION_MIRROR_LOCK_WAIT}s - wait for that run to end, or remove $mirror_lock if no run is fetching the template (WORKFLOWS_INTEGRATION_MIRROR_LOCK_WAIT sets the wait)" ;;
  2) die "the stale template mirror lock $mirror_lock of pid $lock_holder is still being cleared after ${WORKFLOWS_INTEGRATION_MIRROR_LOCK_WAIT}s - if no run is fetching the template, one stopped while clearing it: remove $lock_takeover" ;;
  *) die "$lock_error" ;;
esac
if [ ! -d "$mirror" ]; then
  git init -q --bare --initial-branch=main "$mirror" || die "could not create $mirror"
fi
# The template's tags come too: resolve-version.sh reads them, and without them
# every build is 0.0.1. The marker file says this cache fetched them, so a
# cache written before tags were fetched fetches once more.
if [ -z "$(git -C "$mirror" for-each-ref --format='%(refname)' "refs/pins/$sha")" ] || [ ! -f "$mirror/tags-fetched" ]; then
  log "consumer: fetching $repository at $sha, with its tags"
  git -C "$mirror" fetch -q --no-tags "$upstream/$repository" "+$sha:refs/pins/$sha" "+refs/tags/*:refs/tags/*" ||
    die "could not fetch $repository at $sha from $upstream/$repository"
  : > "$mirror/tags-fetched"
fi
lock_release "$mirror_lock"

scratch="$(mktemp -d "${TMPDIR:-/tmp}/consumer.XXXXXX")"

migrations="${WORKFLOWS_INTEGRATION_MIGRATIONS:-$root/test/integration/consumer-migrations}"
# Listed into a variable first: a failure inside `< <(...)` would not stop the loop.
patches="$(find "$migrations" -maxdepth 1 -name '*.patch' -type f 2> /dev/null | env LC_ALL=C sort)" || die "could not list $migrations"

export GIT_AUTHOR_NAME="integration consumer" GIT_AUTHOR_EMAIL="integration@example.invalid"
export GIT_COMMITTER_NAME="$GIT_AUTHOR_NAME" GIT_COMMITTER_EMAIL="$GIT_AUTHOR_EMAIL"
export GIT_AUTHOR_DATE="2000-01-01T00:00:00Z" GIT_COMMITTER_DATE="2000-01-01T00:00:00Z"
message="test: pin @blinkbitcoin/app-tooling to the snapshot"
target="$repos/$repository.git"

# publish COMMIT FROM - make $target a bare repository whose main is COMMIT,
# read from the repository FROM, with the template's tags that the consumer sha
# already contains (a tag past it would be a release from the future, and
# resolve-version.sh takes the newest tag there is), and print COMMIT.
publish() {
  rm -rf "$target"
  mkdir -p "${target%/*}"
  git init -q --bare --initial-branch=main "$target" || die "could not create $target"
  git -C "$2" push -q --no-verify "$target" "$1:refs/heads/main" || die "could not push the consumer into $target"
  local tags
  # Listed into a variable first: a failure inside $(...) in an argument would not stop the script.
  tags="$(git -C "$mirror" for-each-ref --merged "$sha" --format='+%(refname):%(refname)' refs/tags)" ||
    die "could not list the tags of $repository at $sha"
  if [ -n "$tags" ]; then
    # shellcheck disable=SC2086 # one refspec per line, none with a space
    git -C "$mirror" push -q --no-verify "$target" $tags || die "could not push the template's tags into $target"
  fi
  printf '%s\n' "$1"
}

# app_tooling_on_disk - the tree of this checkout's packages/app-tooling as it
# is on disk, hashed through a temporary index and object directory, so the
# checkout's own are untouched.
app_tooling_on_disk() {
  local common index
  common="$(git -C "$root" rev-parse --path-format=absolute --git-common-dir)" || return
  index="$(git -C "$root" rev-parse --path-format=absolute --git-path index)" || return
  mkdir -p "$scratch/root-objects" || return
  if [ -f "$index" ]; then cp "$index" "$scratch/root-index" || return; fi
  GIT_INDEX_FILE="$scratch/root-index" GIT_OBJECT_DIRECTORY="$scratch/root-objects" \
    GIT_ALTERNATE_OBJECT_DIRECTORIES="$common/objects" git -C "$root" add -A -- packages/app-tooling || return
  GIT_INDEX_FILE="$scratch/root-index" GIT_OBJECT_DIRECTORY="$scratch/root-objects" \
    GIT_ALTERNATE_OBJECT_DIRECTORIES="$common/objects" git -C "$root" write-tree --prefix=packages/app-tooling/
}

# The key: one line per input the pin reads, hashed.
on_disk="$(app_tooling_on_disk)" || die "could not hash $root/packages/app-tooling"
in_snapshot="$(git -C "$snapshot_repository" rev-parse --verify --quiet "$snapshot:packages/app-tooling" || true)"
{
  printf 'format 1\nconsumer %s %s\nversion %s\n' "$repository" "$sha" "$version"
  printf 'snapshot packages/app-tooling %s\n' "${in_snapshot:-none}"
  printf 'checkout packages/app-tooling %s\n' "$on_disk"
  printf 'runner image %s\n' "$WORKFLOWS_INTEGRATION_RUNNER_IMAGE"
} > "$scratch/key"
while IFS= read -r patch; do
  [ -n "$patch" ] || continue
  blob="$(git hash-object "$patch")" || die "could not read $patch"
  printf 'patch %s %s\n' "${patch##*/}" "$blob" >> "$scratch/key"
done <<< "$patches"
key="$(git hash-object "$scratch/key")" || die "could not hash the pin's inputs"
entry="$cache/pinned/$key"

# snapshot_integrity - the snapshot tarball's integrity as pnpm records it:
# sha512 of what the fake GitHub serves, fetched in the runner image on the
# run's network.
snapshot_integrity() {
  # shellcheck disable=SC2016 # expanded by the container's bash
  docker run --rm --network "$WORKFLOWS_INTEGRATION_NETWORK" \
    --add-host "codeload.github.com:$WORKFLOWS_INTEGRATION_GITHUB_ADDRESS" \
    "$WORKFLOWS_INTEGRATION_RUNNER_IMAGE" \
    bash -c 'set -o pipefail; curl -fsS "$0" | node -e "$1"' \
    "https://codeload.github.com/blinkbitcoin/shared-workflows/tar.gz/$snapshot" \
    'const h = require("crypto").createHash("sha512"); process.stdin.on("data", (d) => h.update(d)).on("end", () => console.log("sha512-" + h.digest("base64")))'
}

# docker_could_not_run STATUS STEP - exit 2 naming STEP when STATUS is docker's
# own failure, 125 (it could not create or start the container), or the image's,
# 126 or 127 (the step's command could not be run in it); return for any other
# status, which is the step's own.
docker_could_not_run() {
  local image="$WORKFLOWS_INTEGRATION_RUNNER_IMAGE"
  case "$1" in
    125)
      printf '::error::docker could not start the runner image %s on the network %s for %s (docker exited 125, its message above) - check that Docker is running (docker info), that the image exists (docker image inspect %s; scripts/integration/build-images.sh builds it) and that the network does (docker network inspect %s)\n' \
        "$image" "$WORKFLOWS_INTEGRATION_NETWORK" "$2" "$image" "$WORKFLOWS_INTEGRATION_NETWORK" >&2
      exit 2
      ;;
    126 | 127)
      printf '::error::the runner image %s could not run the command of %s (exit %s: bash, corepack, curl or node missing from it?) - rebuild it with scripts/integration/build-images.sh\n' \
        "$image" "$2" "$1" >&2
      exit 2
      ;;
  esac
}

kept=""
kept_commit=""
if [ -z "${WORKFLOWS_INTEGRATION_CONSUMER_REFRESH:-}" ] && [ -d "$entry" ]; then
  if [ -f "$entry/snapshot" ]; then kept="$(cat "$entry/snapshot")" || kept=""; fi
  kept_commit="$(git -C "$entry" rev-parse --verify --quiet 'main^{commit}' || true)"
  if ! [[ "$kept" =~ ^[0-9a-f]{40}$ ]] || [ -z "$kept_commit" ]; then
    log "consumer: the kept pin $entry is not whole; pinning again"
    kept=""
  fi
fi
if [ -n "$kept" ]; then
  log "consumer: reusing the pin of $repository at $sha kept in $entry"
  # Its last use, which prune-caches.sh reads: a pin not reused for two weeks goes.
  touch "$entry" || warn "could not stamp the kept pin $entry"
  if [ "$kept" = "$snapshot" ]; then
    publish "$kept_commit" "$entry"
    exit 0
  fi
  # The kept commit with every mention of the kept snapshot swapped, built
  # through a temporary index: nothing is checked out.
  swap="$scratch/swap.git"
  git init -q --bare "$swap" || die "could not create $swap"
  printf '%s/objects\n' "$entry" > "$swap/objects/info/alternates"
  export GIT_INDEX_FILE="$scratch/swap-index"
  git -C "$swap" read-tree "$kept_commit" || die "could not read the kept commit $kept_commit"
  files="$(git -C "$swap" grep -l -F "$kept" "$kept_commit" --)" || files=""
  lockfile="$(git -C "$swap" show "$kept_commit:pnpm-lock.yaml" 2> /dev/null)" || lockfile=""
  old_integrity="$(sed -n -E "s|.*integrity: (sha512-[A-Za-z0-9+/=]+).*tarball: https://codeload\.github\.com/blinkbitcoin/shared-workflows/tar\.gz/$kept.*|\1|p" <<< "$lockfile")"
  old_integrity="${old_integrity%%$'\n'*}"
  integrity_swap=()
  if [ -n "$old_integrity" ]; then
    log "consumer: hashing the snapshot's tarball for pnpm-lock.yaml"
    integrity_status=0
    new_integrity="$(snapshot_integrity)" || integrity_status=$?
    docker_could_not_run "$integrity_status" "hashing the snapshot's tarball"
    [ "$integrity_status" -eq 0 ] || die "could not fetch the snapshot's tarball from the fake GitHub to hash it for pnpm-lock.yaml (exit $integrity_status)"
    [[ "$new_integrity" =~ ^sha512-[A-Za-z0-9+/=]+$ ]] || die "the snapshot's tarball hashed to no integrity: $new_integrity"
    integrity_swap=(-e "s|$old_integrity|$new_integrity|g")
  fi
  while IFS= read -r file; do
    [ -n "$file" ] || continue
    path="${file#"$kept_commit":}"
    mode="$(git -C "$swap" ls-tree "$kept_commit" -- "$path")" || die "could not read the mode of $path"
    mode="${mode%% *}"
    git -C "$swap" show "$kept_commit:$path" > "$scratch/file" || die "could not read $path"
    sed -e "s|$kept|$snapshot|g" ${integrity_swap[@]+"${integrity_swap[@]}"} "$scratch/file" > "$scratch/swapped" ||
      die "could not swap the snapshot in $path"
    blob="$(git -C "$swap" hash-object -w "$scratch/swapped")" || die "could not store $path"
    git -C "$swap" update-index --cacheinfo "$mode,$blob,$path" || die "could not stage $path"
  done <<< "$files"
  tree="$(git -C "$swap" write-tree)" || die "could not write the swapped tree"
  commit="$(git -C "$swap" commit-tree --no-gpg-sign -p "$sha" -m "$message $snapshot" "$tree")" ||
    die "could not commit the swapped consumer"
  unset GIT_INDEX_FILE
  publish "$commit" "$swap"
  exit 0
fi

work="$scratch/work"
git init -q --initial-branch=main "$work" || die "could not create $work"
git -C "$work" fetch -q --no-tags "$mirror" "refs/pins/$sha" || die "could not read $sha from $mirror"
git -C "$work" checkout -q -B main "$sha" || die "could not check out $sha in $work"

while IFS= read -r patch; do
  [ -n "$patch" ] || continue
  log "consumer: applying ${patch##*/}"
  if git -C "$work" apply --reverse --check "$patch" > /dev/null 2>&1; then
    printf '::error::the template at %s already carries %s; delete it from test/integration/consumer-migrations/ and its README line\n' "$sha" "${patch##*/}" >&2
    exit 2
  fi
  if ! git -C "$work" apply --index "$patch" >&2; then
    printf '::error::the migration %s does not apply to %s at %s; regenerate it or delete it once the template carries it\n' "$patch" "$repository" "$sha" >&2
    exit 2
  fi
done <<< "$patches"

# Every call of a shared workflow, at the snapshot.
callers=""
for file in "$work"/.github/workflows/*.yml "$work"/.github/workflows/*.yaml; do
  [ -f "$file" ] || continue
  grep -Eq "uses:[[:space:]]*[\"']?blinkbitcoin/shared-workflows/\\.github/workflows/" "$file" || continue
  sed -E "s|(uses:[[:space:]]*[\"']?blinkbitcoin/shared-workflows/\\.github/workflows/[A-Za-z0-9_.-]+)@[^\"'[:space:]]+([\"']?)([[:space:]]+#.*)?\$|\1@$snapshot\2 # v$version|" \
    "$file" > "$scratch/caller" || die "could not pin $file"
  cat "$scratch/caller" > "$file"
  callers="$callers ${file#"$work"/}"
done
[ -n "$callers" ] || die "$repository at $sha calls no shared workflow, so there is nothing to pin to the snapshot"

# corepack enable installs its shims into $HOME/bin, which must exist.
mkdir -p "$scratch/home/bin"
timeouts=()
if [ -n "${WORKFLOWS_INTEGRATION_FETCH_TIMEOUT:-}" ]; then
  require_uint WORKFLOWS_INTEGRATION_FETCH_TIMEOUT:"milliseconds pnpm waits on one request in the pin step"
  timeouts=(-e "PNPM_CONFIG_FETCH_TIMEOUT=$WORKFLOWS_INTEGRATION_FETCH_TIMEOUT" -e "NPM_CONFIG_FETCH_TIMEOUT=$WORKFLOWS_INTEGRATION_FETCH_TIMEOUT")
fi
log "consumer: pinning @blinkbitcoin/app-tooling to $snapshot in$callers"
pin_status=0
docker run --rm --network "$WORKFLOWS_INTEGRATION_NETWORK" \
  --user "$(id -u):$(id -g)" \
  --add-host "registry.npmjs.org:$WORKFLOWS_INTEGRATION_PROXY_ADDRESS" \
  --add-host "github.com:$WORKFLOWS_INTEGRATION_GITHUB_ADDRESS" \
  --add-host "codeload.github.com:$WORKFLOWS_INTEGRATION_GITHUB_ADDRESS" \
  -v "$root:$root:ro" -v "$scratch:$scratch" \
  -e "HOME=$scratch/home" -e COREPACK_ENABLE_DOWNLOAD_PROMPT=0 ${timeouts[@]+"${timeouts[@]}"} \
  -w "$work" \
  "$WORKFLOWS_INTEGRATION_RUNNER_IMAGE" \
  bash -c 'corepack enable --install-directory "$HOME/bin" && PATH="$HOME/bin:$PATH" && exec node "$0" --root "$1"' \
  "$root/packages/app-tooling/dist/bin/fix-tooling-pin.mjs" "$work" >&2 || pin_status=$?
docker_could_not_run "$pin_status" "the pin step"
if [ "$pin_status" -ne 0 ]; then
  die "the pin program could not refresh pnpm-lock.yaml at $snapshot (exit $pin_status) - see its output above, and the package proxy's log $WORKFLOWS_INTEGRATION_PROXY_LOG for a request it missed or refused"
fi

git -C "$work" add -A || die "could not stage the pinned consumer"
git -C "$work" commit -q --no-verify --no-gpg-sign -m "$message $snapshot" ||
  die "could not commit the pinned consumer"
commit="$(git -C "$work" rev-parse HEAD)" || die "could not read the pinned commit"

# Kept under the entry's lock, taken before anything is written, since two
# runs of one key may finish together: without it, one run's `mv` could land
# inside the entry the other had just put in place. The old entry is renamed
# aside first, so a reader sees the old entry or the new one, never one half
# removed. A run that stops releases the lock in its EXIT trap.
mkdir -p "$cache/pinned"
entry_lock="$entry.lock"
lock_status=0
lock_acquire "$entry_lock" "$WORKFLOWS_INTEGRATION_MIRROR_LOCK_WAIT" consumer || lock_status=$?
case "$lock_status" in
  0) ;;
  1) die "the kept pin's lock $entry_lock is still held by pid $lock_holder after ${WORKFLOWS_INTEGRATION_MIRROR_LOCK_WAIT}s - wait for that run to end, or remove $entry_lock if no run is keeping this pin (WORKFLOWS_INTEGRATION_MIRROR_LOCK_WAIT sets the wait)" ;;
  2) die "the stale kept pin lock $entry_lock of pid $lock_holder is still being cleared after ${WORKFLOWS_INTEGRATION_MIRROR_LOCK_WAIT}s - if no run is keeping this pin, one stopped while clearing it: remove $lock_takeover" ;;
  *) die "$lock_error" ;;
esac
# Kept for the next run: written whole under a temporary name, then renamed.
partial="$cache/pinned/.$key.$$"
rm -rf "$partial"
git init -q --bare --initial-branch=main "$partial" || die "could not create $partial"
printf '%s/objects\n' "$mirror" > "$partial/objects/info/alternates"
git -C "$work" push -q --no-verify "$partial" main:refs/heads/main || die "could not keep the pinned consumer in $partial"
printf '%s\n' "$snapshot" > "$partial/snapshot"
aside="$cache/pinned/.$key.old.$$"
if [ -e "$entry" ]; then
  mv "$entry" "$aside" || die "could not move the old kept pin $entry aside"
fi
mv "$partial" "$entry" || die "could not keep the pinned consumer as $entry"
lock_release "$entry_lock"
rm -rf "$aside"

publish "$commit" "$work"
exit
