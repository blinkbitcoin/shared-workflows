#!/usr/bin/env bats
# Every assertion ends in `|| fail "..."` - see test_helper.bash.
#
# A test builds a large input with one command (awk, printf with a brace list),
# never with a shell loop of a thousand turns or more. bats runs a DEBUG trap
# on every command of a test body, so each turn of a loop there costs about
# half a millisecond: a 15,000-line input built by a loop took 7.4 s, where one
# awk building the same bytes took 13 ms. Under the parallel run's load the
# loop stretched to two minutes, the slowest test in the suite, while the
# script it tested ran in 0.08 s.
#
# The search reads the loops whose turn count is a literal: `for ((i = 0; i <
# 15000; ...))`, `for i in $(seq 1 20000)`, `for i in {1..5000}` and a `while`
# counting to one. A polling loop of a few hundred turns, each mostly a sleep,
# stays below the line.
load test_helper

# The loops of a thousand turns or more, as `file:line:text`, in FILE...; a
# comment line is not code.
big_loops() {
  grep -nHE \
    -e 'for \(\([^)]*<=? *[0-9]{4,}' \
    -e 'for [A-Za-z_]+ in .*seq( +[0-9]+)? +[0-9]{4,}' \
    -e 'for [A-Za-z_]+ in .*\{[0-9]+\.\.[0-9]{4,}\}' \
    -e 'while .*-l[te] +"?[0-9]{4,}' \
    "$@" | grep -vE '^[^:]+:[0-9]+:[[:space:]]*#' || true
}

@test "no test builds an input with a shell loop of a thousand turns" {
  local files=() file
  # This file is left out: its second test writes the loops it looks for.
  for file in "$REPO_ROOT"/test/*.bats "$REPO_ROOT"/test/*.bash; do
    case "$file" in */no-big-loops-in-tests.bats) ;; *) files+=("$file") ;; esac
  done
  [ "${#files[@]}" -gt 100 ] || fail "read only ${#files[@]} test files"
  hits="$(big_loops "${files[@]}")"
  [ -z "$hits" ] || fail "build the input with one awk instead: bats runs a trap on every command of a loop in a test body:
$hits"
}

@test "the search catches each loop form and lets one command, a short loop and a comment through" {
  local bad
  for bad in \
    'for ((i = 0; i < 15000; i++)); do title+=x; done' \
    'for ((i = 1; i <= 1000; i++)); do :; done' \
    'for i in $(seq 1 20000); do list+=x; done' \
    'for i in $(seq 5000); do :; done' \
    'for i in {1..2000}; do :; done' \
    'while [ "$i" -lt 9000 ]; do i=$((i + 1)); done'; do
    printf '%s\n' "$bad" > "$BATS_TEST_TMPDIR/bad.bats"
    [ -n "$(big_loops "$BATS_TEST_TMPDIR/bad.bats")" ] || fail "a big loop was not matched: $bad"
  done
  printf '%s\n' \
    "awk 'BEGIN { for (i = 0; i < 15000; i++) print \"9.9.9\" }'" \
    'for _ in $(seq 1 250); do sleep 0.02; done' \
    'for ((i = 0; i < 999; i++)); do :; done' \
    '  # for ((i = 0; i < 15000; i++)) was the slow form' > "$BATS_TEST_TMPDIR/good.bats"
  [ -z "$(big_loops "$BATS_TEST_TMPDIR/good.bats")" ] || fail "matched: $(big_loops "$BATS_TEST_TMPDIR/good.bats")"
}
