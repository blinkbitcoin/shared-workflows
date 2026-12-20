#!/usr/bin/env bash
# One commit of the working tree, exactly as it is on disk, for the fake GitHub
# to serve as blinkbitcoin/shared-workflows (docs/decisions/0027).
#
# Usage: snapshot.sh REPOS_DIR
#
# Writes REPOS_DIR/blinkbitcoin/shared-workflows.git, a bare repository whose
# main (and HEAD) is that commit, and prints the commit. The tree is every file
# git would add: tracked files as they are on disk, staged or not, and
# untracked files that are not ignored; an ignored file, or one deleted on
# disk, is not in it. The commit has no parent and a fixed author, committer
# and date, so the same tree is always the same commit.
#
# The repository snapshotted is this checkout, or WORKFLOWS_INTEGRATION_REPOSITORY
# when set (the tests' own). Nothing of it changes: the tree is built in a
# temporary index (GIT_INDEX_FILE, seeded from the checkout's own index so only
# changed files are hashed again) and the new objects go to a temporary object
# directory beside the repository's (GIT_OBJECT_DIRECTORY, with the
# repository's as an alternate), so its index, refs, stash, working tree and
# object store are as they were. The push into the bare repository skips the
# checkout's hooks, and no git command starts its file system monitor. A file
# marked skip-worktree or assume-unchanged is snapshotted as it is on disk too;
# a skip-worktree file absent from disk (a sparse checkout's) as indexed.
#
# Out of scope: a submodule is recorded as its commit, and its files are not in
# the snapshot; and a file over 100 MB is snapshotted like any other, which the
# real GitHub would refuse.
#
# Prints only the commit on stdout, so a caller reads it with $(...); it opens
# no log group of its own (the caller's group times it).
set -euo pipefail
source "$(dirname "$0")/../lib/common.sh"

usage="usage: snapshot.sh REPOS_DIR"
if [ "$#" -ne 1 ]; then
  printf '::error::%s\n' "$usage" >&2
  exit 2
fi
repos="$1"
require_cmd git

root="$(cd "$(dirname "$0")/../.." && pwd)"
source_dir="${WORKFLOWS_INTEGRATION_REPOSITORY:-$root}"

top="$(git -C "$source_dir" rev-parse --show-toplevel 2> /dev/null)" ||
  die "$source_dir is not a git repository: there is no working tree to snapshot"
index="$(git -C "$top" rev-parse --path-format=absolute --git-path index)" ||
  die "could not find the index of $top"
objects="$(git -C "$top" rev-parse --path-format=absolute --git-path objects)" ||
  die "could not find the object store of $top"

# The bare repository first: the variables below would move its objects too.
bare="$repos/blinkbitcoin/shared-workflows.git"
if [ ! -d "$bare" ]; then
  mkdir -p "${bare%/*}"
  git init -q --bare --initial-branch=main "$bare" || die "could not create $bare"
fi
git -C "$bare" symbolic-ref HEAD refs/heads/main || die "could not point the HEAD of $bare at main"

scratch="$(mktemp -d "${TMPDIR:-/tmp}/snapshot.XXXXXX")"
# shellcheck disable=SC2016 # at_exit runs it later, as a trap would
at_exit 'rm -rf "$scratch"'
mkdir -p "$scratch/objects"
[ ! -f "$index" ] || cp "$index" "$scratch/index"

# Every git below works on the temporary index and object directory only;
# the push's receiving end, a local transport, is given neither.
export GIT_INDEX_FILE="$scratch/index"
export GIT_OBJECT_DIRECTORY="$scratch/objects"
export GIT_ALTERNATE_OBJECT_DIRECTORIES="$objects"
export GIT_AUTHOR_NAME="integration snapshot" GIT_AUTHOR_EMAIL="integration@example.invalid"
export GIT_COMMITTER_NAME="$GIT_AUTHOR_NAME" GIT_COMMITTER_EMAIL="$GIT_AUTHOR_EMAIL"
export GIT_AUTHOR_DATE="2000-01-01T00:00:00Z" GIT_COMMITTER_DATE="2000-01-01T00:00:00Z"

# in_top ARG... - git in the source, never starting its file system monitor:
# core.fsmonitor names a daemon or hook that would run, and write under .git,
# in the user's repository.
in_top() { git -c core.fsmonitor=false -C "$top" "$@"; }

# The copied index keeps the user's skip-worktree and assume-unchanged bits,
# with which `add -A` would take those files as indexed, not as on disk. They
# are cleared in the copy for every such file that is on disk; a skip-worktree
# file that is not (one a sparse checkout left out) stays as indexed.
in_top ls-files -z -v > "$scratch/listing" || die "could not list the index of $top"
: > "$scratch/flagged"
while IFS= read -r -d '' entry; do
  tag="${entry%% *}"
  path="${entry#* }"
  case "$tag" in
    S | s) [ -e "$top/$path" ] || [ -L "$top/$path" ] || continue ;;
    [a-z]) ;;
    *) continue ;;
  esac
  printf '%s\0' "$path" >> "$scratch/flagged"
done < "$scratch/listing"
# update-index applies one such flag a call: the last one given.
if [ -s "$scratch/flagged" ]; then
  for flag in --no-skip-worktree --no-assume-unchanged; do
    in_top update-index -z "$flag" --stdin < "$scratch/flagged" ||
      die "could not clear the skip-worktree and assume-unchanged bits in the temporary index of $top"
  done
fi

# Git trusts an entry's size and time only when the file changed before the
# index was written; one changed in the same second as the index ("racily
# clean") has its content compared. The copy, and update-index above, gave the
# temporary index a newer time, which would make such an entry look settled and
# leave out an edit made right after `git add`. Given the original's time back,
# it reads every file as `git status` does in the checkout itself.
[ ! -f "$index" ] || touch -r "$index" "$scratch/index" ||
  die "could not give the temporary index of $top its original time"
in_top add -A || die "could not read the working tree of $top into a temporary index"
tree="$(in_top write-tree)" || die "could not write the tree of $top"
commit="$(in_top commit-tree --no-gpg-sign -m "integration snapshot" "$tree")" ||
  die "could not commit the tree of $top"

in_top push -q --no-verify --force "$bare" "$commit:refs/heads/main" ||
  die "could not push the snapshot into $bare"
printf '%s\n' "$commit"
exit
