#!/usr/bin/env bats
# secrets.sh, the secret scan. `mise` is a fake that records what gitleaks is
# asked to scan; with REAL_GITLEAKS set it runs the pinned gitleaks as well, for
# the cases that prove a leak is found or left alone.
load test_helper

setup() {
  export GITHUB_WORKSPACE="$BATS_TEST_TMPDIR/consumer"
  export WORKING_DIRECTORY=.
  unset SECRETS_NEW_SINCE SECRETS_CLEAN_FILE REAL_GITLEAKS FAKE_LEAK
  bin="$BATS_TEST_TMPDIR/bin"
  mkdir -p "$bin"
  MISE_LOG="$BATS_TEST_TMPDIR/mise.log"
  export MISE_LOG
  cat > "$bin/mise" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$MISE_LOG"
[ -n "${REAL_GITLEAKS:-}" ] || exit "${FAKE_LEAK:-0}"
while [ "$1" != -- ]; do shift; done
shift
exec "$@"
STUB
  as_fakes "$bin/mise"
  PATH="$bin:$PATH"
  export PATH
  : > "$MISE_LOG"
  script="$REPO_ROOT/scripts/checks/secrets.sh"
  origin="$BATS_TEST_TMPDIR/origin"
}

in_consumer() { git -C "$GITHUB_WORKSPACE" "$@"; }

identity() {
  # A runner has no global identity; set one per repo, like the other suites.
  git -C "$1" config user.email test@example.com
  git -C "$1" config user.name test
}

repo_with_two_commits() {
  git init -q -b trunk "$1"
  identity "$1"
  git -C "$1" commit -q --allow-empty -m one
  git -C "$1" commit -q --allow-empty -m two
}

# A consumer cloned from an origin whose default branch is `trunk`: no default
# is ever guessed from a branch's name.
cloned_consumer() {
  repo_with_two_commits "$origin"
  git clone -q "file://$origin" "$GITHUB_WORKSPACE"
  identity "$GITHUB_WORKSPACE"
}

commit_in_consumer() { in_consumer commit -q --allow-empty -m "$1"; }
sha() { in_consumer rev-parse "$1"; }

scan() { run bash "$script" "$@"; }

# scanned RANGE - gitleaks ran once, redacted, over exactly RANGE.
scanned() {
  [ "$status" -eq 0 ] || fail "exit $status: $output"
  [ "$(wc -l < "$MISE_LOG" | tr -d ' ')" = 1 ] || fail "gitleaks did not run once: $(cat "$MISE_LOG")"
  grep -qF -- "gitleaks git --redact --no-banner --log-opts=$1 ." "$MISE_LOG" \
    || fail "expected a scan of $1, got: $(cat "$MISE_LOG")"
}

scanned_everything() {
  [ "$status" -eq 0 ] || fail "exit $status: $output"
  grep -qF -- "gitleaks git --redact --no-banner ." "$MISE_LOG" || fail "not a full, redacted scan: $(cat "$MISE_LOG")"
}

scanned_nothing() {
  [ "$status" -eq 0 ] || fail "exit $status: $output"
  [ ! -s "$MISE_LOG" ] || fail "gitleaks ran: $(cat "$MISE_LOG")"
  [[ "$output" == *"no new commits"* ]] || fail "does not say there was nothing to scan: $output"
}

@test "scans only the commits since the one the run names" {
  cloned_consumer
  commit_in_consumer three
  commit_in_consumer four
  base="$(sha HEAD~1)"
  SECRETS_NEW_SINCE="$base" scan
  scanned "$base..$(sha HEAD)"
  [[ "$output" == *"1 new commit"* ]] || fail "does not say how many commits it scans: $output"
}

@test "with no commit named, scans what the default branch does not have" {
  cloned_consumer
  commit_in_consumer three
  commit_in_consumer four
  scan
  scanned "$(sha origin/trunk)..$(sha HEAD)"
  [[ "$output" == *"2 new commits"* ]] || fail "does not say how many commits it scans: $output"
}

@test "asks the remote for its default branch when the clone never recorded it, as actions/checkout leaves it" {
  cloned_consumer
  in_consumer remote set-head origin --delete
  commit_in_consumer three
  scan
  scanned "$(sha origin/trunk)..$(sha HEAD)"
}

@test "a branch's first push, whose previous commit is all zeros, is compared with the default branch" {
  cloned_consumer
  commit_in_consumer three
  SECRETS_NEW_SINCE=0000000000000000000000000000000000000000 scan
  scanned "$(sha origin/trunk)..$(sha HEAD)"
}

@test "scans nothing, and says so, when there are no new commits" {
  cloned_consumer
  scan
  scanned_nothing
  SECRETS_NEW_SINCE="$(sha HEAD)" scan
  scanned_nothing
}

@test "a named commit this clone lacks falls back to the default branch" {
  cloned_consumer
  commit_in_consumer three
  SECRETS_NEW_SINCE=1111111111111111111111111111111111111111 scan
  scanned "$(sha origin/trunk)..$(sha HEAD)"
}

@test "a rewritten default branch, whose old tip is gone, is scanned in full rather than reported clean" {
  cloned_consumer
  SECRETS_NEW_SINCE=1111111111111111111111111111111111111111 scan
  scanned_everything
  [[ "$output" == *"::warning::"*"1111111"* ]] || fail "no warning naming the missing commit: $output"
}

@test "scans everything when nothing says which commits are new" {
  repo_with_two_commits "$GITHUB_WORKSPACE"
  scan
  scanned_everything
  [[ "$output" == *"no default branch"* ]] || fail "does not say why: $output"
}

@test "--all scans the whole history, whatever the run names" {
  cloned_consumer
  SECRETS_NEW_SINCE="$(sha HEAD)" scan --all
  scanned_everything
}

@test "refuses an argument it does not know" {
  cloned_consumer
  scan --everything
  [ "$status" -ne 0 ] || fail "an unknown argument passed"
  [[ "$output" == *"usage: secrets.sh [--all]"* ]] || fail "no usage: $output"
  [ ! -s "$MISE_LOG" ] || fail "gitleaks ran: $(cat "$MISE_LOG")"
}

@test "refuses a shallow clone rather than report a partial history as clean" {
  repo_with_two_commits "$origin"
  git clone -q --depth 1 "file://$origin" "$GITHUB_WORKSPACE"
  scan
  [ "$status" -ne 0 ] || fail "a shallow clone passed"
  [[ "$output" == *"fetch-depth: 0"* ]] || fail "no fix in the message: $output"
  [ ! -s "$MISE_LOG" ] || fail "gitleaks ran on a shallow clone: $(cat "$MISE_LOG")"
}

# clean_file - where a run keeps the last clean commit, as the workflow names it
# before anything made its directory.
clean_file() {
  export SECRETS_CLEAN_FILE="$BATS_TEST_TMPDIR/clean/commit"
}
kept() { [ "$(cat "$SECRETS_CLEAN_FILE")" = "$1" ] || fail "kept $(cat "$SECRETS_CLEAN_FILE"), expected $1 ($2)"; }

@test "a clean scan keeps its commit, and the next scan starts there whatever the run names" {
  cloned_consumer
  clean_file
  base="$(sha HEAD)"
  commit_in_consumer three
  SECRETS_NEW_SINCE="$base" scan
  scanned "$base..$(sha HEAD)"
  kept "$(sha HEAD)" "the clean commit"
  clean="$(sha HEAD)"
  # A run cancelled for a newer push: its commit, four, was never scanned.
  commit_in_consumer four
  commit_in_consumer five
  : > "$MISE_LOG"
  SECRETS_NEW_SINCE="$(sha HEAD~1)" scan
  scanned "$clean..$(sha HEAD)"
  kept "$(sha HEAD)" "the newest clean commit"
}

@test "a leak keeps the commit before it, from the very first run, so the next push is red too" {
  cloned_consumer
  clean_file
  base="$(sha HEAD)"
  commit_in_consumer leak
  FAKE_LEAK=1 SECRETS_NEW_SINCE="$base" scan
  [ "$status" -ne 0 ] || fail "a leak passed: $output"
  kept "$base" "the commit before the leak"
  previous="$(sha HEAD)"
  commit_in_consumer unrelated
  : > "$MISE_LOG"
  FAKE_LEAK=1 SECRETS_NEW_SINCE="$previous" scan
  [ "$status" -ne 0 ] || fail "the leak was forgotten: $output"
  grep -qF -- "--log-opts=$base..$(sha HEAD) ." "$MISE_LOG" || fail "the leaking commit was not read again: $(cat "$MISE_LOG")"
  kept "$base" "the commit before the leak, still"
}

@test "a run with no new commits keeps where the next one starts" {
  cloned_consumer
  clean_file
  scan
  scanned_nothing
  kept "$(sha HEAD)" "the commit there was nothing after"
}

@test "a dispatch on the default branch still reads what came after the last clean commit" {
  cloned_consumer
  clean_file
  mkdir -p "${SECRETS_CLEAN_FILE%/*}"
  sha HEAD~1 > "$SECRETS_CLEAN_FILE"
  clean="$(sha HEAD~1)"
  scan
  scanned "$clean..$(sha HEAD)"
}

@test "a kept commit this clone lacks, or that is not behind this one, is not used" {
  cloned_consumer
  clean_file
  mkdir -p "${SECRETS_CLEAN_FILE%/*}"
  base="$(sha HEAD)"
  commit_in_consumer three
  echo 1111111111111111111111111111111111111111 > "$SECRETS_CLEAN_FILE"
  SECRETS_NEW_SINCE="$base" scan
  scanned "$base..$(sha HEAD)"
  # An earlier run started again once a later one was clean.
  commit_in_consumer four
  sha HEAD > "$SECRETS_CLEAN_FILE"
  in_consumer checkout -q --detach HEAD~1
  : > "$MISE_LOG"
  SECRETS_NEW_SINCE="$base" scan
  scanned "$base..$(sha HEAD)"
  kept "$(sha HEAD)" "the older commit, which only makes the next scan read more"
}

@test "--all reads everything and keeps no commit" {
  cloned_consumer
  clean_file
  scan --all
  scanned_everything
  [ ! -e "$SECRETS_CLEAN_FILE" ] || fail "kept $(cat "$SECRETS_CLEAN_FILE")"
}

# A made-up token in two halves, so this file holds nothing a scan would match.
leak_in_consumer() {
  printf 'token = "%s%s"\n' 'ghp_' 'x7Kq2Vb9Lm4Rt8Wz1Yc6Qd3Hs5Jf0PgXeUoI' > "$GITHUB_WORKSPACE/$1"
  in_consumer add -- "$1"
  in_consumer commit -q -m "add $1"
}

@test "the real gitleaks fails on a secret in a new commit, even one a later commit deleted" {
  require_cmd gitleaks
  cloned_consumer
  leak_in_consumer settings.txt
  in_consumer rm -q settings.txt
  in_consumer commit -q -m 'remove it'
  REAL_GITLEAKS=1 scan
  [ "$status" -ne 0 ] || fail "the leak passed: $output"
  [[ "$output" == *"leaks found: 1"* ]] || fail "not the one leak: $output"
}

@test "with the real gitleaks, a leak stays red push after push until its finding is marked as handled" {
  require_cmd gitleaks
  cloned_consumer
  clean_file
  base="$(sha HEAD)"
  leak_in_consumer settings.txt
  leak="$(sha HEAD)"
  REAL_GITLEAKS=1 SECRETS_NEW_SINCE="$base" scan
  [ "$status" -ne 0 ] || fail "the leak passed: $output"
  in_consumer rm -q settings.txt
  in_consumer commit -q -m 'remove it'
  REAL_GITLEAKS=1 SECRETS_NEW_SINCE="$leak" scan
  [ "$status" -ne 0 ] || fail "deleting the key cleared the red: $output"
  previous="$(sha HEAD)"
  printf '%s:settings.txt:github-pat:1\n' "$leak" > "$GITHUB_WORKSPACE/.gitleaksignore"
  in_consumer add .gitleaksignore
  in_consumer commit -q -m 'the key is replaced'
  REAL_GITLEAKS=1 SECRETS_NEW_SINCE="$previous" scan
  [ "$status" -eq 0 ] || fail "the handled finding is still red: $output"
  kept "$(sha HEAD)" "the clean commit"
}

@test "the real gitleaks leaves old commits alone, and --all still reads them" {
  require_cmd gitleaks
  cloned_consumer
  leak_in_consumer settings.txt
  base="$(sha HEAD)"
  commit_in_consumer clean
  REAL_GITLEAKS=1 SECRETS_NEW_SINCE="$base" scan
  [ "$status" -eq 0 ] || fail "an old commit was scanned: $output"
  REAL_GITLEAKS=1 scan --all
  [ "$status" -ne 0 ] || fail "--all missed the old leak: $output"
}
