#!/usr/bin/env bats
# scripts/self/check-coverage-scripts.sh against a fake bundle: which bats files
# it runs under bashcov, which bash it puts first, how it reports a bats file
# that failed, and that the report's verdict is its own. The Ruby halves
# (test/coverage/*.rb) run for real in the last case, when their gems are
# installed (`make check-coverage-scripts` installs them).
load test_helper

setup() {
  script="$REPO_ROOT/scripts/self/check-coverage-scripts.sh"
  export COVERAGE_DIR="$BATS_TEST_TMPDIR/coverage"
  export COVERAGE_TOTAL_FLOOR=50 COVERAGE_FILE_FLOOR=0 COVERAGE_JOBS=2
  # bashcov-run.rb writes the part; a file named in FAKE_FAIL exits 1, as a
  # failing bats run does. coverage-report.rb echoes its arguments and exits
  # FAKE_REPORT_STATUS.
  stub_cmd bundle '
case "$*" in
  install*) exit 0 ;;
  *bashcov-run.rb*)
    shift 3; out="$2"; file="${!#}"
    printf "{}" > "$out"
    case " ${FAKE_FAIL:-} " in *" $(basename "$file") "*) exit 1 ;; esac
    exit 0 ;;
  *coverage-report.rb*) echo "report: $*"; exit "${FAKE_REPORT_STATUS:-0}" ;;
esac
exit 9'
  stub_cmd ruby
  mkdir -p "$BATS_TEST_TMPDIR/suite"
  : > "$BATS_TEST_TMPDIR/suite/one.bats"
  : > "$BATS_TEST_TMPDIR/suite/two.bats"
}

@test "runs every bats file named under bashcov, then reports against both floors" {
  run bash "$script" "$BATS_TEST_TMPDIR/suite/one.bats" "$BATS_TEST_TMPDIR/suite/two.bats"
  [ "$status" -eq 0 ] || fail "failed: $output"
  [ -f "$COVERAGE_DIR/parts/one.json" ] || fail "no part for one.bats: $(ls "$COVERAGE_DIR/parts")"
  [ -f "$COVERAGE_DIR/parts/two.json" ] || fail "no part for two.bats"
  [[ "$output" == *"report: exec ruby $REPO_ROOT/test/coverage/coverage-report.rb $REPO_ROOT $COVERAGE_DIR/parts $COVERAGE_DIR/report.txt 50 0"* ]] \
    || fail "report not run with both floors: $output"
  stub_calls bundle | grep -q '^install --quiet$' || fail "gems not installed: $(stub_calls bundle)"
  stub_calls bundle | grep -q -- "-- [^ ]*/bats $BATS_TEST_TMPDIR/suite/one.bats$" || fail "one.bats not run under bats: $(stub_calls bundle)"
  traced "$output" "Run 2 bats files under bashcov, 2 at a time" || fail "run phase not traced: $output"
  traced "$output" "Report the scripts' line coverage" || fail "report phase not traced: $output"
}

@test "starts the largest bats file first" {
  printf '@test "a" { true; }\n%.0s' 1 2 3 4 5 > "$BATS_TEST_TMPDIR/suite/two.bats"
  COVERAGE_JOBS=1 run bash "$script" "$BATS_TEST_TMPDIR/suite/one.bats" "$BATS_TEST_TMPDIR/suite/two.bats"
  [ "$status" -eq 0 ] || fail "failed: $output"
  [ "$(stub_calls bundle | grep -o '[a-z]*\.bats$' | head -1)" = two.bats ] || fail "two.bats not first: $(stub_calls bundle)"
}

@test "defaults to every bats file under test/" {
  run bash "$script"
  [ "$status" -eq 0 ] || fail "failed: $output"
  local expected
  expected="$(find "$REPO_ROOT/test" -maxdepth 1 -name '*.bats' | wc -l | tr -d ' ')"
  [[ "$output" == *"Run $expected bats files under bashcov"* ]] || fail "not every file under test/ ($expected): $output"
}

@test "warns naming a bats file that failed under coverage, and leaves the verdict to the report" {
  FAKE_FAIL=two.bats run bash "$script" "$BATS_TEST_TMPDIR/suite/one.bats" "$BATS_TEST_TMPDIR/suite/two.bats"
  [ "$status" -eq 0 ] || fail "a failing bats file failed the gate itself: $output"
  [[ "$output" == *"::warning::test/two.bats failed under coverage (its output: $COVERAGE_DIR/logs/two.log)"* ]] \
    || fail "no warning naming two.bats: $output"
  [[ "$output" != *"one.bats failed"* ]] || fail "warned about a passing file: $output"
}

@test "fails when the report finds the coverage below a floor" {
  FAKE_REPORT_STATUS=1 run bash "$script" "$BATS_TEST_TMPDIR/suite/one.bats"
  [ "$status" -eq 1 ] || fail "passed below the floor: $output"
  [[ "$output" == *"the report: $COVERAGE_DIR/report.txt"* ]] || fail "report path not named: $output"
}

@test "fails naming both floors when they are not set" {
  run env -u COVERAGE_TOTAL_FLOOR -u COVERAGE_FILE_FLOOR bash "$script"
  [ "$status" -eq 1 ] || fail "ran without floors: $output"
  [[ "$output" == *COVERAGE_TOTAL_FLOOR* && "$output" == *COVERAGE_FILE_FLOOR* ]] || fail "floors not named: $output"
}

@test "puts the first bash 4.1 or later first on PATH, past an old one and one that fails" {
  mkdir -p "$BATS_TEST_TMPDIR/broken" "$BATS_TEST_TMPDIR/old"
  printf '#!/bin/sh\nexit 1\n' > "$BATS_TEST_TMPDIR/broken/bash"
  printf '#!/bin/sh\necho 302\n' > "$BATS_TEST_TMPDIR/old/bash"
  as_fakes "$BATS_TEST_TMPDIR/broken/bash" "$BATS_TEST_TMPDIR/old/bash"
  local real
  real="$(command -v bash)"
  PATH="$BATS_TEST_TMPDIR/broken:$BATS_TEST_TMPDIR/old:$PATH" run "$real" "$script" "$BATS_TEST_TMPDIR/suite/one.bats"
  [ "$status" -eq 0 ] || fail "failed past the old bash: $output"
  [ -f "$COVERAGE_DIR/parts/one.json" ] || fail "one.bats not run with a new bash first on PATH"
}

@test "fails naming the fix when no bash on PATH is 4.1 or later" {
  mkdir -p "$BATS_TEST_TMPDIR/only"
  printf '#!/bin/sh\necho 302\n' > "$BATS_TEST_TMPDIR/only/bash"
  as_fakes "$BATS_TEST_TMPDIR/only/bash"
  ln -s "$(command -v dirname)" "$BATS_TEST_TMPDIR/only/dirname"
  ln -s "$(command -v bats)" "$BATS_TEST_TMPDIR/only/bats"
  local real
  real="$(command -v bash)"
  PATH="$BATS_TEST_TMPDIR/only:$BATS_TEST_TMPDIR/stub-bin" run "$real" "$script"
  [ "$status" -eq 1 ] || fail "ran without a new bash: $output"
  [[ "$output" == *"no bash 4.1 or later on PATH"*"brew install bash"* ]] || fail "fix not named: $output"
}

@test "measures a script through its own test and through a temporary copy, for real" {
  require_cmd bats
  rm -f "$BATS_TEST_TMPDIR/stub-bin/bundle" "$BATS_TEST_TMPDIR/stub-bin/ruby"
  BUNDLE_GEMFILE="$REPO_ROOT/test/coverage/Gemfile" BUNDLE_PATH="$REPO_ROOT/.gems" bundle check >/dev/null 2>&1 \
    || skip "bashcov's gems are not installed (make check-coverage-scripts installs them)"
  # A test that runs scripts/self/test-group.sh as it is and as a copy: the
  # copy's hits land on the original.
  cat > "$BATS_TEST_TMPDIR/suite/one.bats" <<EOF
@test "group" {
  bash "$REPO_ROOT/scripts/self/test-group.sh" repository > /dev/null
  mkdir -p "\$BATS_TEST_TMPDIR/copy"
  cp -R "$REPO_ROOT/scripts" "\$BATS_TEST_TMPDIR/copy/"
  run bash "\$BATS_TEST_TMPDIR/copy/scripts/self/test-group.sh" nope
  [ "\$status" -eq 1 ]
}
EOF
  COVERAGE_TOTAL_FLOOR=0 COVERAGE_JOBS=1 run bash "$script" "$BATS_TEST_TMPDIR/suite/one.bats"
  [ "$status" -eq 0 ] || fail "failed: $output"
  local row
  row="$(grep ' scripts/self/test-group.sh$' "$COVERAGE_DIR/report.txt")" || fail "no row for test-group.sh: $(cat "$COVERAGE_DIR/report.txt")"
  [[ "$row" != *" 0.00%"* ]] || fail "test-group.sh not measured: $row"
  # The `die` for an unknown group ran only in the copy.
  local line hits
  line="$(grep -n 'die "test-group: no group' "$REPO_ROOT/scripts/self/test-group.sh" | cut -d: -f1)"
  hits="$(ruby -rjson -e 'puts JSON.parse(File.read(ARGV[0]))[ARGV[1]][Integer(ARGV[2]) - 1].to_i' \
    "$COVERAGE_DIR/parts/one.json" "$(cd "$REPO_ROOT" && pwd -P)/scripts/self/test-group.sh" "$line")"
  [ "$hits" -gt 0 ] || fail "the copy's hit on line $line did not land on the original"
  grep -q 'total over' "$COVERAGE_DIR/report.txt" || fail "no total: $(cat "$COVERAGE_DIR/report.txt")"
  COVERAGE_TOTAL_FLOOR=100 COVERAGE_JOBS=1 run bash "$script" "$BATS_TEST_TMPDIR/suite/one.bats"
  [ "$status" -eq 1 ] || fail "passed a 100% floor: $output"
  [[ "$output" == *"below the floor of 100.00%"* ]] || fail "floor not named: $output"
}
