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
# checkout's hooks.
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
trap 'rm -rf "$scratch"' EXIT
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

git -C "$top" add -A || die "could not read the working tree of $top into a temporary index"
tree="$(git -C "$top" write-tree)" || die "could not write the tree of $top"
commit="$(git -C "$top" commit-tree --no-gpg-sign -m "integration snapshot" "$tree")" ||
  die "could not commit the tree of $top"

git -C "$top" push -q --no-verify --force "$bare" "$commit:refs/heads/main" ||
  die "could not push the snapshot into $bare"
printf '%s\n' "$commit"
