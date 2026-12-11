#!/usr/bin/env bats
# Every assertion ends in `|| fail "..."` - see test_helper.bash.
#
# scripts/integration/snapshot.sh: one commit of the working tree, as it is on
# disk, in a bare repository the fake GitHub serves as
# blinkbitcoin/shared-workflows. git is real here: the proof is the source
# repository's own state, read before and after.
#
# Covered: a modified file, a staged file, an untracked file and a staged file
# changed again on disk are snapshotted as they are on disk, an ignored file
# and a file deleted on disk are not; the working tree's `git status
# --porcelain`, the index file, the refs, the stash and the object store are
# byte-identical before and after; the commit printed is the bare repository's
# main and HEAD, a root commit with a fixed author, the same for the same tree
# and replaced on a second run; a linked worktree's own index is the one read;
# the source's pre-push hook never runs, nor its core.fsmonitor hook; a file
# marked skip-worktree or assume-unchanged snapshotted as on disk, with the
# bits left in the source's index, and a skip-worktree file absent from disk
# kept as indexed; a source with no commit yet; and the
# usage errors (no argument, a source that is not a git repository), an index
# that cannot be listed and bits that cannot be cleared in the copy.

load test_helper

SCRIPT="$REPO_ROOT/scripts/integration/snapshot.sh"

setup() {
  require_cmd git
  SOURCE="$BATS_TEST_TMPDIR/source"
  REPOS="$BATS_TEST_TMPDIR/repos"
  BARE="$REPOS/blinkbitcoin/shared-workflows.git"
  export WORKFLOWS_INTEGRATION_REPOSITORY="$SOURCE"
  git init -q --initial-branch=main "$SOURCE"
  printf '*.log\n' > "$SOURCE/.gitignore"
  printf 'kept\n' > "$SOURCE/committed.txt"
  printf 'before\n' > "$SOURCE/modified.txt"
  printf 'gone\n' > "$SOURCE/deleted.txt"
  in_source add -A
  in_source commit -q -m initial
}

# in_source ARG... - git in the source repository, with an identity of its own.
in_source() { git -C "$SOURCE" -c user.name=test -c user.email=test@example.invalid "$@"; }

# dirty - the four kinds of change Review Focus 4 names, and two more.
dirty() {
  printf 'after\n' > "$SOURCE/modified.txt"
  printf 'staged\n' > "$SOURCE/staged.txt"
  in_source add staged.txt
  printf 'staged first\n' > "$SOURCE/restaged.txt"
  in_source add restaged.txt
  printf 'then changed\n' > "$SOURCE/restaged.txt"
  printf 'untracked\n' > "$SOURCE/untracked.txt"
  printf 'ignored\n' > "$SOURCE/ignored.log"
  rm "$SOURCE/deleted.txt"
}

# state DIR - everything of the repository at DIR a snapshot must not change.
state() {
  local git_dir
  git_dir="$(git -C "$1" rev-parse --absolute-git-dir)"
  git --no-optional-locks -C "$1" status --porcelain=v1 --untracked-files=all
  printf 'index %s\n' "$(cksum < "$(git -C "$1" rev-parse --path-format=absolute --git-path index)")"
  git -C "$1" for-each-ref --format='%(objectname) %(refname)'
  printf 'head %s\n' "$(git -C "$1" symbolic-ref -q HEAD || true)"
  git -C "$1" stash list
  printf 'objects %s\n' "$(find "$git_dir/objects" -type f | env LC_ALL=C sort | cksum)"
}

# files - the paths the snapshot's main holds, one per line.
files() { git -C "$BARE" ls-tree -r --name-only main; }

@test "the snapshot holds modified, staged and untracked files as they are on disk, and no ignored or deleted one" {
  dirty
  run bash "$SCRIPT" "$REPOS"
  [ "$status" -eq 0 ] || fail "status $status: $output"
  local tree
  tree="$(files)"
  for name in .gitignore committed.txt modified.txt staged.txt restaged.txt untracked.txt; do
    grep -qxF "$name" <<< "$tree" || fail "$name is not in the snapshot: $tree"
  done
  not_contains "$tree" ignored.log || fail "the ignored file is in the snapshot: $tree"
  not_contains "$tree" deleted.txt || fail "the file deleted on disk is in the snapshot: $tree"
  [ "$(git -C "$BARE" show main:modified.txt)" = after ] || fail "modified.txt: $(git -C "$BARE" show main:modified.txt)"
  [ "$(git -C "$BARE" show main:restaged.txt)" = "then changed" ] || fail "restaged.txt is not as on disk: $(git -C "$BARE" show main:restaged.txt)"
}

@test "a file changed in the same second as the index is snapshotted as it is on disk, as git status sees it" {
  # Size, time and inode alike, ctime not trusted: only git's racy-entry check
  # (the entry no older than the index) tells the change apart, and only while
  # the index keeps its own time.
  in_source config core.trustctime false
  printf 'staged first\n' > "$SOURCE/restaged.txt"
  touch -t 202001010000.00 "$SOURCE/restaged.txt"
  in_source add restaged.txt
  printf 'then changed\n' > "$SOURCE/restaged.txt"
  touch -t 202001010000.00 "$SOURCE/restaged.txt" "$(git -C "$SOURCE" rev-parse --path-format=absolute --git-path index)"
  # --no-optional-locks: a plain status writes the index back, with a new time.
  local seen
  seen="$(in_source --no-optional-locks status --porcelain=v1)"
  [[ "$seen" =~ (^|$'\n').M\ restaged\.txt ]] || fail "git status itself misses the change: $seen"
  run bash "$SCRIPT" "$REPOS"
  [ "$status" -eq 0 ] || fail "status $status: $output"
  [ "$(git -C "$BARE" show main:restaged.txt)" = "then changed" ] || fail "restaged.txt is not as on disk: $(git -C "$BARE" show main:restaged.txt)"
}

@test "the working tree, its status, the index, the refs, the stash and the object store are untouched" {
  printf 'stashed\n' > "$SOURCE/committed.txt"
  in_source stash -q
  dirty
  local before after
  before="$(state "$SOURCE")"
  run bash "$SCRIPT" "$REPOS"
  [ "$status" -eq 0 ] || fail "status $status: $output"
  after="$(state "$SOURCE")"
  [ "$after" = "$before" ] || fail "the source changed: $(diff <(printf '%s\n' "$before") <(printf '%s\n' "$after"))"
  [ "$(cat "$SOURCE/restaged.txt")" = "then changed" ] || fail "the working tree changed"
}

@test "prints the commit, which is the bare repository's main and HEAD: a root commit with a fixed author" {
  run bash "$SCRIPT" "$REPOS"
  [ "$status" -eq 0 ] || fail "status $status: $output"
  [[ "$output" =~ ^[0-9a-f]{40}$ ]] || fail "not one commit on stdout: $output"
  [ "$(git -C "$BARE" rev-parse main)" = "$output" ] || fail "main is not the commit printed"
  [ "$(git -C "$BARE" symbolic-ref HEAD)" = refs/heads/main ] || fail "HEAD: $(git -C "$BARE" symbolic-ref HEAD)"
  [ "$(git -C "$BARE" rev-parse --is-bare-repository)" = true ] || fail "not bare"
  [ -z "$(git -C "$BARE" log -1 --format=%P main)" ] || fail "the snapshot has a parent: $(git -C "$BARE" log -1 --format=%P main)"
  [ "$(git -C "$BARE" log -1 --format='%an <%ae> %aI' main)" = "integration snapshot <integration@example.invalid> 2000-01-01T00:00:00Z" ] ||
    fail "author: $(git -C "$BARE" log -1 --format='%an <%ae> %aI' main)"
}

@test "the same tree gives the same commit, and a changed one replaces main" {
  run bash "$SCRIPT" "$REPOS"
  [ "$status" -eq 0 ] || fail "status $status: $output"
  local first="$output"
  run bash "$SCRIPT" "$REPOS"
  [ "$status" -eq 0 ] || fail "status $status: $output"
  [ "$output" = "$first" ] || fail "the same tree gave $output, then $first"
  printf 'new\n' > "$SOURCE/new.txt"
  run bash "$SCRIPT" "$REPOS"
  [ "$status" -eq 0 ] || fail "status $status: $output"
  [ "$output" != "$first" ] || fail "a changed tree gave the same commit"
  [ "$(git -C "$BARE" rev-parse main)" = "$output" ] || fail "main was not replaced"
  files | grep -qxF new.txt || fail "new.txt is not in the snapshot: $(files)"
}

@test "a linked worktree is snapshotted from its own index and files, and both checkouts are untouched" {
  local worktree="$BATS_TEST_TMPDIR/worktree" before_main before_worktree
  in_source worktree add -q -b topic "$worktree"
  printf 'only in the worktree\n' > "$worktree/topic.txt"
  printf 'staged in the worktree\n' > "$worktree/topic-staged.txt"
  git -C "$worktree" add topic-staged.txt
  printf 'only in main\n' > "$SOURCE/main-only.txt"
  before_main="$(state "$SOURCE")"
  before_worktree="$(state "$worktree")"
  WORKFLOWS_INTEGRATION_REPOSITORY="$worktree" run bash "$SCRIPT" "$REPOS"
  [ "$status" -eq 0 ] || fail "status $status: $output"
  files | grep -qxF topic.txt || fail "the worktree's untracked file is missing: $(files)"
  files | grep -qxF topic-staged.txt || fail "the worktree's staged file is missing: $(files)"
  not_contains "$(files)" main-only.txt || fail "the main checkout's file is in the worktree's snapshot"
  [ "$(state "$SOURCE")" = "$before_main" ] || fail "the main checkout changed"
  [ "$(state "$worktree")" = "$before_worktree" ] || fail "the worktree changed"
}

@test "the source's pre-push hook never runs" {
  printf '#!/bin/bash\ntouch "%s"\nexit 1\n' "$BATS_TEST_TMPDIR/hook-ran" > "$SOURCE/.git/hooks/pre-push"
  as_fakes "$SOURCE/.git/hooks/pre-push"
  run bash "$SCRIPT" "$REPOS"
  [ "$status" -eq 0 ] || fail "status $status: $output"
  [ ! -e "$BATS_TEST_TMPDIR/hook-ran" ] || fail "the pre-push hook ran"
}

@test "the source's core.fsmonitor hook never runs" {
  printf '#!/bin/bash\ntouch "%s"\nexit 1\n' "$BATS_TEST_TMPDIR/monitor-ran" > "$BATS_TEST_TMPDIR/monitor"
  as_fakes "$BATS_TEST_TMPDIR/monitor"
  dirty
  in_source config core.fsmonitor "$BATS_TEST_TMPDIR/monitor"
  run bash "$SCRIPT" "$REPOS"
  [ "$status" -eq 0 ] || fail "status $status: $output"
  [ ! -e "$BATS_TEST_TMPDIR/monitor-ran" ] || fail "the core.fsmonitor hook ran"
  [ "$(git -C "$BARE" show main:modified.txt)" = after ] || fail "modified.txt: $(git -C "$BARE" show main:modified.txt)"
}

@test "skip-worktree and assume-unchanged files are snapshotted as on disk, and their bits stay in the source's index" {
  printf 'hidden before\n' > "$SOURCE/skipped.txt"
  printf 'assumed before\n' > "$SOURCE/assumed.txt"
  printf 'sparse\n' > "$SOURCE/sparse.txt"
  in_source add skipped.txt assumed.txt sparse.txt
  in_source commit -q -m flagged
  in_source update-index --skip-worktree skipped.txt sparse.txt
  in_source update-index --assume-unchanged assumed.txt
  printf 'hidden after\n' > "$SOURCE/skipped.txt"
  printf 'assumed after\n' > "$SOURCE/assumed.txt"
  rm "$SOURCE/sparse.txt"
  local before
  before="$(git -C "$SOURCE" ls-files -v)"
  run bash "$SCRIPT" "$REPOS"
  [ "$status" -eq 0 ] || fail "status $status: $output"
  [ "$(git -C "$BARE" show main:skipped.txt)" = "hidden after" ] || fail "skipped.txt: $(git -C "$BARE" show main:skipped.txt)"
  [ "$(git -C "$BARE" show main:assumed.txt)" = "assumed after" ] || fail "assumed.txt: $(git -C "$BARE" show main:assumed.txt)"
  [ "$(git -C "$BARE" show main:sparse.txt)" = sparse ] || fail "the sparse file is not as indexed: $(files)"
  [ "$(git -C "$SOURCE" ls-files -v)" = "$before" ] || fail "the source's index bits changed: $(git -C "$SOURCE" ls-files -v)"
}

@test "a source with no commit yet is snapshotted too" {
  rm -rf "$SOURCE"
  git init -q "$SOURCE"
  printf 'first\n' > "$SOURCE/first.txt"
  run bash "$SCRIPT" "$REPOS"
  [ "$status" -eq 0 ] || fail "status $status: $output"
  [ "$(files)" = first.txt ] || fail "files: $(files)"
}

@test "no REPOS_DIR exits 2 with the usage" {
  run bash "$SCRIPT"
  [ "$status" -eq 2 ] || fail "status $status: $output"
  contains "$output" "usage: snapshot.sh REPOS_DIR" || fail "no usage: $output"
}

@test "a source that is not a git repository fails, naming it" {
  mkdir -p "$BATS_TEST_TMPDIR/plain"
  WORKFLOWS_INTEGRATION_REPOSITORY="$BATS_TEST_TMPDIR/plain" run bash "$SCRIPT" "$REPOS"
  [ "$status" -eq 1 ] || fail "status $status: $output"
  contains "$output" "$BATS_TEST_TMPDIR/plain" || fail "the source is not named: $output"
  [ ! -e "$BARE" ] || fail "a bare repository was written"
}

@test "an index that cannot be listed, or bits that cannot be cleared in the copy, fail naming the source" {
  local real_git
  real_git="$(command -v git)"
  printf 'flagged\n' > "$SOURCE/flagged.txt"
  in_source add flagged.txt
  in_source update-index --skip-worktree flagged.txt
  for step in ls-files update-index; do
    stub_cmd git "case \" \$* \" in *\" $step \"*) exit 1 ;; esac; exec $(printf '%q' "$real_git") \"\$@\""
    run bash "$SCRIPT" "$REPOS"
    [ "$status" -eq 1 ] || fail "$step: status $status: $output"
    contains "$output" "$SOURCE" || fail "$step: the source is not named: $output"
  done
  contains "$output" "could not clear the skip-worktree and assume-unchanged bits" || fail "update-index: $output"
}
