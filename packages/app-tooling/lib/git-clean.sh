# Shared helper for "regenerate, then fail if that changed anything" checks
# (generated.sh). Source it; do not execute.
# shellcheck shell=bash

# snapshot_paths INDEX PATH... - record the working tree under PATH..., tracked
# changes and untracked files alike, in the throwaway git index INDEX, so
# assert_unchanged_since can tell what a later step changed from what was
# already there. Writes blobs to the object store and nothing else: HEAD, the
# real index and the working tree are untouched.
# --no-renames throughout: with rename detection a staged rename lists only its new
# name, so the old path would stay in the snapshot as if it were still there.
snapshot_paths() {
  local index="$1"
  shift
  GIT_INDEX_FILE="$index" git read-tree HEAD
  # What differs from HEAD (staged or not, deletions included) plus what is
  # untracked. Listed rather than `git add`ed: a path the generator has not
  # written yet is no error to a listing, where `git add` refuses it.
  {
    git diff HEAD --no-renames --name-only -z -- "$@"
    git ls-files --others --exclude-standard -z -- "$@"
  } | GIT_INDEX_FILE="$index" git update-index --add --remove -z --stdin
}

# assert_unchanged_since INDEX PATH... - fail, naming the files, when anything
# under PATH... was modified, deleted or added since snapshot_paths INDEX. A
# change that was already uncommitted before the snapshot is not reported.
assert_unchanged_since() {
  local index="$1"
  shift
  local paths=("$@")
  local diff_status untracked
  if GIT_INDEX_FILE="$index" git diff --no-renames --exit-code -- "${paths[@]}" >/dev/null; then
    diff_status=0
  else
    diff_status=1
  fi
  untracked=$(GIT_INDEX_FILE="$index" git ls-files --others --exclude-standard -- "${paths[@]}")
  if [ "$diff_status" -ne 0 ] || [ -n "$untracked" ]; then
    {
      echo "generated output is out of date under: ${paths[*]}"
      GIT_INDEX_FILE="$index" git diff --no-renames --stat -- "${paths[@]}"
      [ -n "$untracked" ] && printf 'untracked files:\n%s\n' "$untracked"
    } >&2
    return 1
  fi
}
