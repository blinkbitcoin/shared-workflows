#!/usr/bin/env bash
# A mirror of every action the workflows use, for the fake GitHub to serve
# (docs/decisions/0027): act clones each action it runs from github.com, and
# inside the sealed network github.com is the fake.
#
# Usage: mirror-actions.sh [--refresh] CACHE_DIR REPOS_DIR [WORKFLOW...]
#
# Reads every `uses: owner/repository[/path]@ref` in .github/workflows/*.yml
# (and .yaml) and .github/actions/*/action.yml (and .yaml) of this checkout, or
# of WORKFLOWS_INTEGRATION_REPOSITORY when set (the run passes a scenario's
# clone of the snapshot, its caller included), in each WORKFLOW file given
# (the other scenarios' callers), and of each action it reaches:
# an action's own action.yml (or action.yaml, or the workflow file a path ending
# in .yml names) at its ref is read the same way, recursively, each use once.
# For each owner/repository@ref it makes sure CACHE_DIR/owner/repository.git, a
# bare mirror, holds that ref - a tag as the tag, a branch as the branch, a
# 40-character sha under refs/pins/<sha> - fetching it, shallow, from the real
# GitHub (WORKFLOWS_INTEGRATION_UPSTREAM, for the tests) only when it does not.
# A tag or a branch moves, but the mirror keeps the commit it last fetched:
# it is frozen there until --refresh (which `make test-integration
# ARGS=--record` passes) asks the real GitHub again and moves it. A sha pin
# never moves, and is never fetched again.
# A sha must resolve to exactly that commit, or the run fails naming the file
# and line of the use. Then each mirrored repository is cloned bare into
# REPOS_DIR/owner/repository.git, with a main branch for HEAD (at the first ref
# mirrored, when the mirror has none: a clone asks for HEAD, which nothing
# here mirrors).
#
# Not mirrored: a local use (./...), which the checkout serves; a use of
# blinkbitcoin/shared-workflows, which the snapshot serves, both skipped
# without a word; and a docker:// image, which is no repository, named on
# stderr.
#
# CACHE_DIR is shared by every checkout and worktree on the machine, so two
# runs can mirror the same repository at once. Each repository's mirror is
# read, created, fetched into and copied only under its lock,
# CACHE_DIR/owner/repository.git.lock, a directory made with mkdir (which only
# one process can make) holding the holder's pid: a run that finds it held
# says so once on stderr and waits, then finds the ref the other run fetched.
# A lock whose pid is no longer running is stale (the run was killed) and is
# cleared; one still held after WORKFLOWS_INTEGRATION_MIRROR_LOCK_WAIT seconds
# (default 600) fails, naming it. A new mirror is created under a temporary
# name and renamed whole, so one a killed run left half made is never read.
#
# The fetches use plain https and no token, outside the sealed run. Prints each
# owner/repository@ref mirrored and the commit it is at, one
# `owner/repository@ref COMMIT` per line, on stdout; progress and notes go
# to stderr. It opens no log group of its own (the caller's group times it).
set -euo pipefail
source "$(dirname "$0")/../lib/common.sh"

usage="usage: mirror-actions.sh [--refresh] CACHE_DIR REPOS_DIR [WORKFLOW...]"
refresh=""
if [ "${1:-}" = --refresh ]; then
  refresh=1
  shift
fi
if [ "$#" -lt 2 ]; then
  printf '::error::%s\n' "$usage" >&2
  exit 2
fi
cache="$1"
repos="$2"
shift 2
extra=("$@")
require_cmd git awk
export WORKFLOWS_INTEGRATION_MIRROR_LOCK_WAIT="${WORKFLOWS_INTEGRATION_MIRROR_LOCK_WAIT:-600}"
require_uint WORKFLOWS_INTEGRATION_MIRROR_LOCK_WAIT:"seconds to wait for another run's lock on a mirror"

root="$(cd "$(dirname "$0")/../.." && pwd)"
source_dir="${WORKFLOWS_INTEGRATION_REPOSITORY:-$root}"
upstream="${WORKFLOWS_INTEGRATION_UPSTREAM:-https://github.com}"

# uses_in LABEL - every `uses:` line of the YAML on stdin, as "LABEL:LINE<TAB>VALUE",
# the value without quotes or a trailing comment.
uses_in() {
  awk -v label="$1" -v quote="'" '
    /^[[:space:]]*(-[[:space:]]+)?uses:/ {
      value = $0
      sub(/^[[:space:]]*(-[[:space:]]+)?uses:[[:space:]]*/, "", value)
      sub(/[[:space:]]+#.*$/, "", value)
      sub(/[[:space:]]+$/, "", value)
      gsub(/"/, "", value)
      gsub(quote, "", value)
      printf "%s:%d\t%s\n", label, NR, value
    }'
}

# source_uses - the uses of the checkout's workflows and composite actions,
# then of each WORKFLOW given.
source_uses() {
  local file
  for file in "$source_dir"/.github/workflows/*.yml "$source_dir"/.github/workflows/*.yaml \
    "$source_dir"/.github/actions/*/action.yml "$source_dir"/.github/actions/*/action.yaml; do
    [ -f "$file" ] || continue
    uses_in "${file#"$source_dir"/}" < "$file" || return
  done
  for file in ${extra[@]+"${extra[@]}"}; do
    [ -f "$file" ] || die "no workflow $file to read the uses of"
    # shellcheck disable=SC2094 # the path is the label, never written to
    uses_in "$file" < "$file" || return
  done
}

is_sha() { [[ "$1" =~ ^[0-9a-f]{40}$ ]]; }

# lock_mirror MIRROR - hold MIRROR's lock, MIRROR.lock, waiting while another
# running process holds it and clearing it when its holder is gone. One lock at
# a time: unlock_mirror, and the exit, release it.
held_lock=""
lock_mirror() {
  local lock="$1.lock" holder current said="" deadline
  deadline=$((SECONDS + WORKFLOWS_INTEGRATION_MIRROR_LOCK_WAIT))
  mkdir -p "${lock%/*}" || die "could not create ${lock%/*}"
  until mkdir "$lock" 2> /dev/null; do
    holder="$(cat "$lock/pid" 2> /dev/null)" || holder=""
    if [ -n "$holder" ] && ! kill -0 "$holder" 2> /dev/null; then
      log "mirror-actions: clearing the stale lock $lock of pid $holder, which is no longer running"
      current="$(cat "$lock/pid" 2> /dev/null)" || current=""
      [ "$current" != "$holder" ] || rm -rf "$lock"
      continue
    fi
    if [ "$SECONDS" -ge "$deadline" ]; then
      die "the mirror lock $lock is still held by pid ${holder:-unknown} after ${WORKFLOWS_INTEGRATION_MIRROR_LOCK_WAIT}s - wait for that run to end, or remove $lock if no run is mirroring (WORKFLOWS_INTEGRATION_MIRROR_LOCK_WAIT sets the wait)"
    fi
    if [ -z "$said" ]; then
      log "mirror-actions: waiting for the lock $lock, held by pid ${holder:-unknown}"
      said=1
    fi
    sleep 0.2
  done
  held_lock="$lock"
  printf '%s\n' "$$" > "$lock/pid" || die "could not write $lock/pid"
}
unlock_mirror() {
  [ -z "$held_lock" ] || rm -rf "$held_lock"
  held_lock=""
}
trap unlock_mirror EXIT

# mirror_ref REPOSITORY REF WHERE - make sure the cache's mirror of REPOSITORY
# holds REF, fetching it when it does not, or, with --refresh, when REF is a
# tag or branch this run has not asked the real GitHub about yet; sets
# `mirror` and `commit`.
mirror_ref() {
  local repository="$1" ref="$2" where="$3" held="" refname listing source partial
  mirror="$cache/$repository.git"
  lock_mirror "$mirror"
  if [ -d "$mirror" ]; then
    held="$(git -C "$mirror" for-each-ref --format='%(refname)' "refs/pins/$ref" "refs/tags/$ref" "refs/heads/$ref")" ||
      die "could not read the refs of $mirror"
  else
    partial="$mirror.partial.$$"
    rm -rf "$partial"
    git init -q --bare --initial-branch=main "$partial" || die "could not create $partial"
    mv "$partial" "$mirror" || die "could not rename $partial to $mirror"
  fi
  refname="${held%%$'\n'*}"
  if [ -n "$refresh" ] && ! is_sha "$ref"; then
    case "$refreshed" in
      *" $repository@$ref "*) ;;
      *)
        refreshed="$refreshed$repository@$ref "
        refname=""
        ;;
    esac
  fi
  if [ -z "$refname" ]; then
    if is_sha "$ref"; then
      refname="refs/pins/$ref"
      source="$ref"
    else
      listing="$(git ls-remote "$upstream/$repository" "refs/tags/$ref" "refs/heads/$ref")" ||
        die "$where: could not list the refs of $upstream/$repository for $repository@$ref"
      if [ -n "$(awk -v r="refs/tags/$ref" '$2 == r' <<< "$listing")" ]; then
        refname="refs/tags/$ref"
      elif [ -n "$(awk -v r="refs/heads/$ref" '$2 == r' <<< "$listing")" ]; then
        refname="refs/heads/$ref"
      else
        die "$where: $repository@$ref is no tag or branch of $upstream/$repository"
      fi
      source="$refname"
    fi
    log "mirror-actions: fetching $repository@$ref"
    git -C "$mirror" fetch -q --no-tags --depth 1 "$upstream/$repository" "+$source:$refname" ||
      die "$where: could not fetch $repository@$ref from $upstream/$repository"
  fi
  commit="$(git -C "$mirror" rev-parse "$refname^{commit}")" ||
    die "$where: $refname of $mirror is not a commit"
  if is_sha "$ref" && [ "$commit" != "$ref" ]; then
    die "$where: $repository@$ref resolves to the commit $commit, not to $ref - pin the commit itself (the sha of a tag is not one)"
  fi
  unlock_mirror
}

found="$(source_uses)"
queue=()
while IFS= read -r line; do
  [ -z "$line" ] || queue+=("$line")
done <<< "$found"

seen=" "
mirrored=" "
refreshed=" "
copies=$'\n'
i=0
while [ "$i" -lt "${#queue[@]}" ]; do
  item="${queue[$i]}"
  i=$((i + 1))
  where="${item%%$'\t'*}"
  use="${item#*$'\t'}"
  case "$use" in
    ./*) continue ;;
    docker://*)
      log "mirror-actions: $where uses $use, an image and no repository: not mirrored"
      continue
      ;;
    blinkbitcoin/shared-workflows@* | blinkbitcoin/shared-workflows/*) continue ;;
    */*@*) ;;
    *) die "$where: uses: $use names no owner/repository@ref" ;;
  esac
  case "$seen" in *" $use "*) continue ;; esac
  seen="$seen$use "

  name="${use%@*}"
  ref="${use##*@}"
  owner="${name%%/*}"
  rest="${name#*/}"
  repository="$owner/${rest%%/*}"
  path=""
  [ "$rest" = "${rest%%/*}" ] || path="${rest#*/}"
  [ -n "$owner" ] && [ -n "${rest%%/*}" ] && [ -n "$ref" ] || die "$where: uses: $use names no owner/repository@ref"

  mirror_ref "$repository" "$ref" "$where"
  case "$mirrored" in
    *" $repository@$ref "*) ;;
    *)
      mirrored="$mirrored$repository@$ref "
      printf '%s %s\n' "$repository@$ref" "$commit"
      ;;
  esac
  case "$copies" in
    *$'\n'"$repository "*) ;;
    *) copies="$copies$repository $commit"$'\n' ;;
  esac

  case "$path" in
    *.yml | *.yaml) candidates=("$path") ;;
    "") candidates=(action.yml action.yaml) ;;
    *) candidates=("$path/action.yml" "$path/action.yaml") ;;
  esac
  file=""
  for candidate in "${candidates[@]}"; do
    if text="$(git -C "$mirror" show "$commit:$candidate" 2> /dev/null)"; then
      file="$candidate"
      break
    fi
  done
  if [ -z "$file" ]; then
    wanted="$(printf '%s or ' "${candidates[@]}")"
    die "$where: $use has no ${wanted% or } at $commit"
  fi
  nested="$(uses_in "$repository@$ref:$file" <<< "$text")"
  while IFS= read -r line; do
    [ -z "$line" ] || queue+=("$line")
  done <<< "$nested"
done

while read -r repository first; do
  [ -n "$repository" ] || continue
  target="$repos/$repository.git"
  rm -rf "$target"
  mkdir -p "${target%/*}"
  lock_mirror "$cache/$repository.git"
  git clone -q --mirror "$cache/$repository.git" "$target" || die "could not copy $cache/$repository.git into $target"
  unlock_mirror
  if ! git -C "$target" rev-parse -q --verify refs/heads/main > /dev/null; then
    git -C "$target" update-ref refs/heads/main "$first" || die "could not give $target a main branch"
  fi
  git -C "$target" symbolic-ref HEAD refs/heads/main || die "could not point the HEAD of $target at main"
done <<< "$copies"
