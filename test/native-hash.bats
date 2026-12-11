#!/usr/bin/env bats
load test_helper
# The resolver names its rule on stderr; stdout is the hash alone.
@test "hash is 16 hex chars and stable" {
  run bash -c "bash '$REPO_ROOT/scripts/ci/native-hash.sh' '$FIXTURES/consumer' 2>/dev/null"; [ "$status" -eq 0 ]; [[ "$output" =~ ^[0-9a-f]{16}$ ]] || fail "assertion failed; output: $output"
  first="$output"; run bash -c "bash '$REPO_ROOT/scripts/ci/native-hash.sh' '$FIXTURES/consumer' 2>/dev/null"; [ "$output" = "$first" ] || fail "not stable: $output"
}
# lock_set DIRECTORY KEY VERSION - set the version of an importers["."] entry of
# DIRECTORY's pnpm-lock.yaml, in the document that holds the importers (the
# lockfile has two). Fails when the file did not change, so an edit that matched
# nothing cannot pass for a "no change" case.
lock_set() {
  local lock="$1/pnpm-lock.yaml" before
  before="$(shasum -a 256 "$lock")"
  yq -i "(select(document_index == 1) | .importers[\".\"].$2.version) = \"$3\"" "$lock"
  [ "$(shasum -a 256 "$lock")" != "$before" ] || fail "the edit of $2 changed nothing in the lockfile"
}

@test "hash changes when a native dep version changes but not for a jest bump" {
  require_cmd yq
  cp -R "$FIXTURES/consumer" "$BATS_TEST_TMPDIR/c"
  base=$(bash "$REPO_ROOT/scripts/ci/native-hash.sh" "$BATS_TEST_TMPDIR/c")
  lock_set "$BATS_TEST_TMPDIR/c" 'devDependencies.jest' '30.5.9'   # a test runner is not native: keeps the hash
  [ "$(bash "$REPO_ROOT/scripts/ci/native-hash.sh" "$BATS_TEST_TMPDIR/c")" = "$base" ] || fail "a jest bump moved the hash"
  lock_set "$BATS_TEST_TMPDIR/c" 'dependencies.expo' '58.1.3'   # the expo version is native: moves it
  [ "$(bash "$REPO_ROOT/scripts/ci/native-hash.sh" "$BATS_TEST_TMPDIR/c")" != "$base" ] || fail "an expo version bump kept the hash"
}
@test "NATIVE_EXTRA_GLOBS folds in the contents of the matched files, not just the pattern" {
  cp -R "$FIXTURES/consumer" "$BATS_TEST_TMPDIR/c"
  mkdir -p "$BATS_TEST_TMPDIR/c/fastlane"
  printf 'lane :one\n' > "$BATS_TEST_TMPDIR/c/fastlane/Fastfile.rb"
  base=$(bash "$REPO_ROOT/scripts/ci/native-hash.sh" "$BATS_TEST_TMPDIR/c")
  with_glob=$(NATIVE_EXTRA_GLOBS='fastlane/*.rb' bash "$REPO_ROOT/scripts/ci/native-hash.sh" "$BATS_TEST_TMPDIR/c")
  [ "$with_glob" != "$base" ]
  printf 'lane :two\n' > "$BATS_TEST_TMPDIR/c/fastlane/Fastfile.rb"
  changed=$(NATIVE_EXTRA_GLOBS='fastlane/*.rb' bash "$REPO_ROOT/scripts/ci/native-hash.sh" "$BATS_TEST_TMPDIR/c")
  [ "$changed" != "$with_glob" ]
}
@test "NATIVE_EXTRA_GLOBS matching nothing is not an error" {
  run env NATIVE_EXTRA_GLOBS='nowhere/*.rb other/*' bash -c "bash '$REPO_ROOT/scripts/ci/native-hash.sh' '$FIXTURES/consumer' 2>/dev/null"
  [ "$status" -eq 0 ]
  [[ "$output" =~ ^[0-9a-f]{16}$ ]] || fail "assertion failed; output: $output"
}

# --- the bare native stack ----------------------------------------------------
#
# A bare app's ios/ and android/ are committed build input, so an edit to them
# must move the cache key; an Expo app's keys must stay exactly what they were.

# A git checkout of the bare fixture to edit freely.
bare_copy() {
  cp -R "$FIXTURES/consumer-bare" "$BATS_TEST_TMPDIR/b"
  git -C "$BATS_TEST_TMPDIR/b" init -q
  git -C "$BATS_TEST_TMPDIR/b" add -A
}

hash_of() { bash "$REPO_ROOT/scripts/ci/native-hash.sh" "$1" 2>/dev/null; }

@test "a bare app's hash moves with an edit to a tracked file under ios/ or android/" {
  bare_copy
  base="$(hash_of "$BATS_TEST_TMPDIR/b")"
  [[ "$base" =~ ^[0-9a-f]{16}$ ]] || fail "not a hash: $base"
  printf '# a pod\n' >> "$BATS_TEST_TMPDIR/b/ios/Podfile"
  ios="$(hash_of "$BATS_TEST_TMPDIR/b")"
  [ "$ios" != "$base" ] || fail "a Podfile edit kept the cache key"
  printf '// a change\n' >> "$BATS_TEST_TMPDIR/b/android/app/build.gradle"
  [ "$(hash_of "$BATS_TEST_TMPDIR/b")" != "$ios" ] || fail "a build.gradle edit kept the cache key"
}

@test "a bare app's untracked build output does not move it, and a deleted tracked file does" {
  bare_copy
  base="$(hash_of "$BATS_TEST_TMPDIR/b")"
  mkdir -p "$BATS_TEST_TMPDIR/b/ios/Pods"
  printf 'generated\n' > "$BATS_TEST_TMPDIR/b/ios/Pods/Manifest.lock"
  [ "$(hash_of "$BATS_TEST_TMPDIR/b")" = "$base" ] || fail "ignored build output moved the key"
  rm "$BATS_TEST_TMPDIR/b/ios/Podfile"
  run bash "$REPO_ROOT/scripts/ci/native-hash.sh" "$BATS_TEST_TMPDIR/b"
  [ "$status" -eq 0 ] || fail "a deleted tracked file failed the hash: $output"
  [ "$(hash_of "$BATS_TEST_TMPDIR/b")" != "$base" ] || fail "a deletion kept the key"
}

@test "an Expo app's hash ignores ios/ and android/, so its keys stay what they were" {
  cp -R "$FIXTURES/consumer" "$BATS_TEST_TMPDIR/e"
  base="$(hash_of "$BATS_TEST_TMPDIR/e")"
  mkdir -p "$BATS_TEST_TMPDIR/e/ios"
  printf 'prebuild output\n' > "$BATS_TEST_TMPDIR/e/ios/Podfile"
  [ "$(hash_of "$BATS_TEST_TMPDIR/e")" = "$base" ] || fail "prebuild output moved an Expo app's key"
}

@test "a bare app with no committed native files hashes exactly as before" {
  cp -R "$FIXTURES/consumer" "$BATS_TEST_TMPDIR/e"
  git -C "$BATS_TEST_TMPDIR/e" init -q
  expo="$(hash_of "$BATS_TEST_TMPDIR/e")"
  [ "$(WORKFLOWS_NATIVE_STACK_INPUT=bare hash_of "$BATS_TEST_TMPDIR/e")" = "$expo" ] || fail "an empty native list changed the key"
}

@test "the stack it hashes for is the one the input names, and an invalid one fails" {
  bare_copy
  bare="$(hash_of "$BATS_TEST_TMPDIR/b")"
  [ "$(WORKFLOWS_NATIVE_STACK_INPUT=expo hash_of "$BATS_TEST_TMPDIR/b")" != "$bare" ] || fail "the input did not decide"
  WORKFLOWS_NATIVE_STACK_INPUT=rn run bash "$REPO_ROOT/scripts/ci/native-hash.sh" "$BATS_TEST_TMPDIR/b"
  [ "$status" -ne 0 ] || fail "accepted rn: $output"
  contains "$output" "could not resolve the native stack of" || fail "output: $output"
}

@test "a bare app outside a git checkout cannot list its native files, and says so" {
  cp -R "$FIXTURES/consumer-bare" "$BATS_TEST_TMPDIR/b"
  WORKFLOWS_NATIVE_STACK_INPUT=bare run bash "$REPO_ROOT/scripts/ci/native-hash.sh" "$BATS_TEST_TMPDIR/b"
  [ "$status" -ne 0 ] || fail "hashed without git: $output"
  contains "$output" "git could not list ios/ and android/" || fail "output: $output"
}
