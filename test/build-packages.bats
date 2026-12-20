#!/usr/bin/env bats
# Every assertion ends in `|| fail "..."` - see test_helper.bash.
#
# scripts/self/build-packages.sh against a repository of its own in
# $BATS_TEST_TMPDIR, with pnpm a fake on PATH: package a has a build, package b
# has none, and a's committed dist/ holds one file. FAKE_BUILD is what the fake
# `pnpm run build` does inside the package (a shell line), FAKE_INSTALL_FAIL and
# FAKE_BUILD_FAIL make a step fail.

load test_helper

SCRIPT="$REPO_ROOT/scripts/self/build-packages.sh"

setup() {
  require_cmd node git
  repo="$BATS_TEST_TMPDIR/repo"
  mkdir -p "$repo/packages/a/dist" "$repo/packages/b"
  printf '{ "name": "a", "scripts": { "build": "node build.mjs" } }\n' > "$repo/packages/a/package.json"
  printf '{ "name": "b", "scripts": { "test": "node --test" } }\n' > "$repo/packages/b/package.json"
  printf 'export const a = 1;\n' > "$repo/packages/a/dist/index.mjs"
  git -C "$repo" init -q
  git -C "$repo" add -A
  git -C "$repo" -c user.name=t -c user.email=t@example.invalid commit -q -m init
  stub_cmd pnpm '
directory="$2"
case "$3" in
  install) [ -z "${FAKE_INSTALL_FAIL:-}" ] || exit 1 ;;
  run)
    [ -z "${FAKE_BUILD_FAIL:-}" ] || exit 1
    cd "$directory" && eval "${FAKE_BUILD:-:}"
    ;;
esac'
}

@test "each package with a build script is installed from its lockfile and built, in a timed group; one without is left alone" {
  run bash "$SCRIPT" --root "$repo"
  [ "$status" -eq 0 ] || fail "status $status: $output"
  [ "$(stub_calls pnpm)" = "--dir $repo/packages/a install --frozen-lockfile
--dir $repo/packages/a run build" ] || fail "pnpm calls: $(stub_calls pnpm)"
  traced "$output" "Build packages/a" || fail "the build is not a timed group: $output"
  [[ "$output" == *"built: packages/a"* ]] || fail "no summary of what was built: $output"
  [[ "$output" != *"every package's dist/"* ]] || fail "it checked without --check: $output"
}

@test "--check passes when the build writes exactly what is committed" {
  FAKE_BUILD='printf "export const a = 1;\n" > dist/index.mjs' run bash "$SCRIPT" --root "$repo" --check
  [ "$status" -eq 0 ] || fail "status $status: $output"
  [[ "$output" == *"every package's dist/ is what its src/ builds"* ]] || fail "no verdict: $output"
}

@test "--check fails on a built file that differs, naming it and the fix" {
  FAKE_BUILD='printf "export const a = 2;\n" > dist/index.mjs' run bash "$SCRIPT" --root "$repo" --check
  [ "$status" -eq 1 ] || fail "status $status: $output"
  [[ "$output" == *" M packages/a/dist/index.mjs"* ]] || fail "the changed file is not named: $output"
  [[ "$output" == *"::error::a package's committed dist/ is not what its src/ builds"*"run 'make build-packages' and commit dist/"* ]] \
    || fail "no ::error:: with the fix: $output"
}

@test "--check fails on a file the build adds and on one it no longer writes" {
  FAKE_BUILD='printf "x\n" > dist/new.mjs' run bash "$SCRIPT" --root "$repo" --check
  [ "$status" -eq 1 ] || fail "added: status $status: $output"
  [[ "$output" == *"?? packages/a/dist/new.mjs"* ]] || fail "the added file is not named: $output"
  rm "$repo/packages/a/dist/new.mjs"
  FAKE_BUILD='rm dist/index.mjs' run bash "$SCRIPT" --root "$repo" --check
  [ "$status" -eq 1 ] || fail "removed: status $status: $output"
  [[ "$output" == *" D packages/a/dist/index.mjs"* ]] || fail "the removed file is not named: $output"
}

@test "--check looks only at dist/: a change elsewhere in the tree is not its business" {
  printf 'changed\n' > "$repo/packages/a/README.md"
  run bash "$SCRIPT" --root "$repo" --check
  [ "$status" -eq 0 ] || fail "status $status: $output"
}

@test "a failed install or build stops it, naming the package" {
  FAKE_INSTALL_FAIL=1 run bash "$SCRIPT" --root "$repo"
  [ "$status" -eq 1 ] || fail "install: status $status: $output"
  [[ "$output" == *"::error::build-packages.sh: installing packages/a's dependencies from its lockfile failed"* ]] || fail "install: $output"
  FAKE_BUILD_FAIL=1 run bash "$SCRIPT" --root "$repo"
  [ "$status" -eq 1 ] || fail "build: status $status: $output"
  [[ "$output" == *"::error::build-packages.sh: packages/a's build failed"* ]] || fail "build: $output"
}

@test "a repository with no package to build is an error, not a pass" {
  rm -r "$repo/packages/a"
  run bash "$SCRIPT" --root "$repo" --check
  [ "$status" -eq 1 ] || fail "status $status: $output"
  [[ "$output" == *"::error::build-packages.sh: no package under $repo/packages has a build script"* ]] || fail "$output"
}

@test "a package.json that is not JSON stops it, naming the file" {
  printf '{ not json\n' > "$repo/packages/b/package.json"
  run bash "$SCRIPT" --root "$repo"
  [ "$status" -eq 1 ] || fail "status $status: $output"
  [[ "$output" == *"::error::$repo/packages/b/package.json is not valid JSON"* ]] || fail "$output"
}

@test "an unknown argument, or --root without a directory, is a usage error" {
  run bash "$SCRIPT" --nope
  [ "$status" -eq 1 ] || fail "unknown: status $status: $output"
  [[ "$output" == *"unknown argument '--nope' (usage: build-packages.sh [--root DIR] [--check])"* ]] || fail "unknown: $output"
  run bash "$SCRIPT" --root
  [ "$status" -eq 1 ] || fail "--root: status $status: $output"
  [[ "$output" == *"--root needs a directory"* ]] || fail "--root: $output"
}

@test "without pnpm on PATH it says so before building anything" {
  run env PATH="$(dirname "$(command -v node)"):/usr/bin:/bin" bash "$SCRIPT" --root "$repo"
  [ "$status" -eq 1 ] || fail "status $status: $output"
  [[ "$output" == *"::error::missing command: pnpm"* ]] || fail "$output"
}
