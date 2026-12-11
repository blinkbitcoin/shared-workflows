#!/usr/bin/env bats
load test_helper

setup() {
  repo="$BATS_TEST_TMPDIR/repo"
  mkdir -p "$repo/src/graphql/generated"
  git -C "$repo" init -q -b main
  git -C "$repo" config user.email "test@example.com"
  git -C "$repo" config user.name "Test"
  echo "original" > "$repo/src/graphql/generated/schema.ts"
  git -C "$repo" add .
  git -C "$repo" commit -q -m "initial"
  index="$BATS_TEST_TMPDIR/snapshot-index"
}

# run_lib FUNCTION - source the helpers in the repo and call FUNCTION with the
# snapshot index and the generated path.
run_lib() {
  bash -c '
    set -euo pipefail
    cd "$1"
    source "$2/scripts/lib/common.sh"
    source "$2/scripts/lib/git-clean.sh"
    "$3" "$4" "src/graphql/generated"
  ' _ "$repo" "$REPO_ROOT" "$1" "$index"
}

@test "passes when nothing changed since the snapshot" {
  run_lib snapshot_paths
  run run_lib assert_unchanged_since
  [ "$status" -eq 0 ] || fail "an unchanged tree must pass: $output"
}

@test "fails on a tracked file changed after the snapshot, naming it" {
  run_lib snapshot_paths
  echo "changed" > "$repo/src/graphql/generated/schema.ts"
  run run_lib assert_unchanged_since
  [ "$status" -ne 0 ] || fail "a change after the snapshot must fail"
  [[ "$output" == *"schema.ts"* ]] || fail "the file is not named: $output"
}

@test "fails on a new untracked file, which a bare git diff misses" {
  run_lib snapshot_paths
  echo "new" > "$repo/src/graphql/generated/new-file.ts"
  run run_lib assert_unchanged_since
  [ "$status" -ne 0 ] || fail "a new file must fail"
  [[ "$output" == *"new-file.ts"* ]] || fail "the file is not named: $output"
}

@test "fails on a file deleted after the snapshot" {
  run_lib snapshot_paths
  rm "$repo/src/graphql/generated/schema.ts"
  run run_lib assert_unchanged_since
  [ "$status" -ne 0 ] || fail "a deletion must fail"
  [[ "$output" == *"schema.ts"* ]] || fail "the file is not named: $output"
}

@test "an uncommitted change or untracked file from before the snapshot passes" {
  echo "edited, not committed" > "$repo/src/graphql/generated/schema.ts"
  echo "added, not committed" > "$repo/src/graphql/generated/added.ts"
  run_lib snapshot_paths
  run run_lib assert_unchanged_since
  [ "$status" -eq 0 ] || fail "work that was already there must not fail: $output"
}

@test "the snapshot leaves HEAD, the real index and the working tree alone" {
  echo "staged" > "$repo/src/graphql/generated/schema.ts"
  git -C "$repo" add src/graphql/generated/schema.ts
  echo "untracked" > "$repo/src/graphql/generated/added.ts"
  local head status_before
  head="$(git -C "$repo" rev-parse HEAD)"
  status_before="$(git -C "$repo" status --porcelain)"
  run_lib snapshot_paths
  [ "$(git -C "$repo" rev-parse HEAD)" = "$head" ] || fail "HEAD moved"
  [ "$(git -C "$repo" status --porcelain)" = "$status_before" ] || fail "the index or tree changed: $(git -C "$repo" status --porcelain)"
}

@test "a staged rename of a generated file is seen as a delete and an add, not missed" {
  git -C "$repo" mv src/graphql/generated/schema.ts src/graphql/generated/renamed.ts
  run_lib snapshot_paths
  # After the snapshot, put the original name back: a change the snapshot must see.
  git -C "$repo" mv src/graphql/generated/renamed.ts src/graphql/generated/schema.ts
  run run_lib assert_unchanged_since
  [ "$status" -ne 0 ] || fail "undoing a staged rename must fail"
  [[ "$output" == *"schema.ts"* ]] || fail "the old path is not named: $output"
  [[ "$output" == *"renamed.ts"* ]] || fail "the new path is not named: $output"
}
