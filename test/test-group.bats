#!/usr/bin/env bats
# Every assertion ends in `|| fail "..."` - see test_helper.bash.
#
# scripts/self/test-group.sh: the bats files of one of the three groups
# self-unit.yml's Tests matrix runs side by side. Covered: the three groups
# together list every file of this repository once; a file goes to the group
# of the script it is named after, by each of the names script-coverage.bats
# allows; a name two areas share is settled by the path the file names, and is
# an error when it names neither; a file named after no script is the
# repository's; an unknown group, no group and no test files each stop it.
load test_helper

SCRIPT="$REPO_ROOT/scripts/self/test-group.sh"

# A tree of its own to group: the script and common.sh, beside the scripts and
# test files a case writes. Prints its root.
tree() {
  local root="$BATS_TEST_TMPDIR/tree"
  mkdir -p "$root/scripts/self" "$root/scripts/lib" "$root/test"
  cp "$SCRIPT" "$root/scripts/self/test-group.sh"
  cp "$REPO_ROOT/scripts/lib/common.sh" "$root/scripts/lib/common.sh"
  printf '%s\n' "$root"
}

# touch_in ROOT PATH...: an empty file at each PATH under ROOT.
touch_in() {
  local root="$1" path
  shift
  for path in "$@"; do
    mkdir -p "$(dirname "$root/$path")"
    : > "$root/$path"
  done
}

@test "the three groups together list every test file of this repository once" {
  local all="" group listed
  for group in native-release ci-security repository; do
    run bash "$SCRIPT" "$group"
    [ "$status" -eq 0 ] || fail "$group exited $status: $output"
    [ -n "$output" ] || fail "$group listed nothing"
    all+="$output"$'\n'
  done
  listed="$(sed '/^$/d' <<<"$all" | env LC_ALL=C sort)"
  [ -z "$(uniq -d <<<"$listed")" ] || fail "in two groups: $(uniq -d <<<"$listed")"
  [ "$listed" = "$(cd "$REPO_ROOT" && find test -maxdepth 1 -name '*.bats' | env LC_ALL=C sort)" ] ||
    fail "not every file is in a group: $(diff <(printf '%s\n' "$listed") <(cd "$REPO_ROOT" && find test -maxdepth 1 -name '*.bats' | env LC_ALL=C sort))"
}

@test "this repository's files go to the group of the script they test" {
  local group file
  for pair in native-release:test/verify-ios.bats native-release:test/fingerprint-gate.bats native-release:test/build-env.bats \
    ci-security:test/changed-class.bats ci-security:test/binaries.bats \
    repository:test/workflow-shape.bats repository:test/lib-build-env.bats repository:test/test-group.bats; do
    group="${pair%%:*}" file="${pair#*:}"
    run bash "$SCRIPT" "$group"
    grep -qx "$file" <<<"$output" || fail "$file is not in $group: $output"
  done
}

@test "a file is grouped by its plain name, its area and name, or its whole path" {
  local root
  root="$(tree)"
  touch_in "$root" scripts/e2e/boot.sh scripts/ota/export.sh scripts/native/bare/prebuild.sh scripts/ci/lint.sh \
    test/boot.bats test/ota-export.bats test/native-bare-prebuild.bats test/lint.bats test/docs-facts.bats
  run bash "$root/scripts/self/test-group.sh" native-release
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$output" = $'test/boot.bats\ntest/native-bare-prebuild.bats\ntest/ota-export.bats' ] || fail "native-release: $output"
  run bash "$root/scripts/self/test-group.sh" ci-security
  [ "$output" = "test/lint.bats" ] || fail "ci-security: $output"
  run bash "$root/scripts/self/test-group.sh" repository
  [ "$output" = "test/docs-facts.bats" ] || fail "a file named after no script is not the repository's: $output"
}

@test "the areas that are in neither named list, and a new one, are the repository's" {
  local root
  root="$(tree)"
  touch_in "$root" scripts/lib/x.sh scripts/self/y.sh scripts/integration/run.sh scripts/runner/host-setup.sh scripts/brand-new/z.sh \
    test/x.bats test/y.bats test/integration-run.bats test/runner-host-setup.bats test/brand-new-z.bats
  run bash "$root/scripts/self/test-group.sh" repository
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$output" = $'test/brand-new-z.bats\ntest/integration-run.bats\ntest/runner-host-setup.bats\ntest/x.bats\ntest/y.bats' ] ||
    fail "repository: $output"
  run bash "$root/scripts/self/test-group.sh" ci-security
  [ -z "$output" ] || fail "listed in ci-security: $output"
}

@test "a name two areas share goes to the area whose script the file names" {
  local root
  root="$(tree)"
  touch_in "$root" scripts/lib/build-env.sh scripts/release/build-env.sh
  printf 'run bash "$REPO_ROOT/scripts/release/build-env.sh"\n' > "$root/test/build-env.bats"
  run bash "$root/scripts/self/test-group.sh" native-release
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$output" = "test/build-env.bats" ] || fail "not settled by the path it names: $output"
  run bash "$root/scripts/self/test-group.sh" repository
  [ -z "$output" ] || fail "also listed in repository: $output"
}

@test "a name two areas share, in a file that names neither path, stops it" {
  local root
  root="$(tree)"
  touch_in "$root" scripts/lib/build-env.sh scripts/release/build-env.sh test/build-env.bats
  run bash "$root/scripts/self/test-group.sh" repository
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "::error::test-group: test/build-env.bats is named after scripts in several areas (lib release) and names none of their paths" ||
    fail "output: $output"
}

@test "an unknown group, no group and no test files each stop it" {
  run bash "$SCRIPT" nope
  [ "$status" -eq 1 ] || fail "unknown group exited $status: $output"
  contains "$output" "::error::test-group: no group 'nope'; the groups are native-release, ci-security and repository" ||
    fail "output: $output"
  run bash "$SCRIPT"
  [ "$status" -ne 0 ] || fail "no group exited 0: $output"
  contains "$output" "usage: test-group.sh native-release|ci-security|repository" || fail "output: $output"
  local root
  root="$(tree)"
  run bash "$root/scripts/self/test-group.sh" repository
  [ "$status" -eq 1 ] || fail "no test files exited $status: $output"
  contains "$output" "::error::test-group: no test/*.bats under $root" || fail "output: $output"
}
