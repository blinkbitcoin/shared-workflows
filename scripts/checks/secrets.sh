#!/usr/bin/env bash
# Scan the consumer's new commits for committed secrets with gitleaks: the
# commits themselves, not the working tree, since a key committed and deleted in
# a later commit is still in the repository, and still needs rotating. Commits an
# earlier run has seen are not read again. A consumer's .gitleaks.toml (and
# .gitleaksignore) at its root is picked up by gitleaks itself; this script adds
# no allowlist of its own.
#
# Usage: secrets.sh [--all]
#   --all  scan every commit of every branch instead. Slow on a long history:
#          for a new app, or a gitleaks that recognises more kinds of secrets.
#
# Env: SECRETS_NEW_SINCE - the commit the new ones come after (a pull request's
#   base, a push's previous tip). Empty, or the all-zero sha of a branch's first
#   push: every commit the remote's default branch does not have.
# SECRETS_CLEAN_FILE - a file holding the last commit that scanned clean, which
#   the workflow keeps from run to run on the default branch. When it names a
#   commit behind this one, the new commits start there instead: a leak stays red
#   on every later push until its finding is in .gitleaksignore, and a push whose
#   run was cancelled is read by the next one. Written by every scan but --all:
#   the newest commit once it is clean, and until then the one before the new ones.
set -euo pipefail
source "$(dirname "$0")/../lib/common.sh"
source "$(dirname "$0")/../lib/versions.sh"
require_cmd git mise

everything=false
case "$#:${1:-}" in
  0:) ;;
  1:--all) everything=true ;;
  *) die "usage: secrets.sh [--all]" ;;
esac

root="$(consumer_root)"
cd "$root"

# A shallow clone lacks commits, and a scan of what is left reads as clean when
# it is not. The check workflow fetches everything for this step.
if [ "$(git rev-parse --is-shallow-repository)" = "true" ]; then
  die "secrets.sh: $root is a shallow clone, so the scan would miss commits - check out with fetch-depth: 0"
fi

scan() { mise x "gitleaks@$GITLEAKS_VERSION" -- gitleaks git --redact --no-banner "$@" .; }

scan_everything() {
  log "secrets.sh: scanning every commit of every branch"
  scan
  exit
}

# commit_of REVISION - print its full sha; returns 1 when this clone lacks it.
commit_of() { git rev-parse --verify --quiet --end-of-options "$1^{commit}"; }

# default_branch - print the tip of the remote's default branch. actions/checkout
# never records which branch that is, so the remote is asked when the clone does
# not know. Returns 1 when there is no answer.
default_branch() {
  local name
  commit_of refs/remotes/origin/HEAD && return
  name="$(git ls-remote --symref origin HEAD 2>/dev/null | sed -n 's|^ref: refs/heads/\(.*\)[[:space:]]HEAD$|\1|p')" || return 1
  [ -n "$name" ] || return 1
  commit_of "refs/remotes/origin/$name"
}

[ "$everything" = false ] || scan_everything

clean_file="${SECRETS_CLEAN_FILE:-}"
# keep COMMIT - the next scan starts after COMMIT, when there is a file to say so.
keep() {
  [ -n "$clean_file" ] || return 0
  mkdir -p "$(dirname "$clean_file")"
  printf '%s\n' "$1" > "$clean_file"
}
# last_clean - print the commit the file names; returns 1 when there is none, or
# it is not behind this one (a rewritten branch, an earlier run started again).
last_clean() {
  local kept
  [ -n "$clean_file" ] && [ -f "$clean_file" ] || return 1
  kept="$(commit_of "$(sed -n 1p "$clean_file")")" || return 1
  git merge-base --is-ancestor "$kept" HEAD || return 1
  printf '%s\n' "$kept"
}

named="${SECRETS_NEW_SINCE:-}"
# All zeros: a branch's first push has no previous commit.
case "$named" in *[!0]*) ;; *) named='' ;; esac

since="$(last_clean)" || since=''
[ -n "$since" ] || [ -z "$named" ] || since="$(commit_of "$named")" || since=''
missing=''
if [ -z "$since" ]; then
  missing="$named"
  since="$(default_branch)" || {
    log "::notice::secrets.sh: no default branch to compare with, so every commit counts as new"
    scan_everything
  }
fi

head="$(commit_of HEAD)"
count="$(git rev-list --count "$since..$head")"
if [ "$count" -eq 0 ]; then
  # The default branch itself, rewritten: its old tip is gone, and comparing it
  # with itself would call the rewritten commits clean without reading them.
  if [ -n "$missing" ]; then
    log "::warning::secrets.sh: this clone lacks $missing, the commit the new ones come after"
    scan_everything
  fi
  log "secrets.sh: no new commits since $since, nothing to scan"
  keep "$head"
  exit 0
fi

plural=s
[ "$count" -ne 1 ] || plural=''
log "secrets.sh: scanning $count new commit$plural since $since"
keep "$since"
scan "--log-opts=$since..$head"
keep "$head"
