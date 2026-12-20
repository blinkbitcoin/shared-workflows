#!/usr/bin/env bats
# Every assertion ends in `|| fail "..."` - see test_helper.bash.
#
# No shell script sets an EXIT trap of its own: it calls at_exit
# (scripts/lib/common.sh), and then ends with `exit`. macOS's /bin/bash 3.2
# runs an EXIT trap after an unset variable (set -u) or a ${name:?} has stopped
# the script with $? set to 0, and the script exits 0: a script that crashed
# reported success, on every Mac that runs it with that bash. at_exit keeps
# the status; it tells a clean end from that crash only by an `exit`, on
# every bash, so the script's last command is one.
#
# Comment lines are left out: several say what was replaced, and why.
load test_helper

# FILE:LINE: TEXT for each line that sets a trap on EXIT (or 0), alone or
# with other signals. at_exit's own trap, in common.sh and in the plugin's
# copy of it, is the one allowed.
EXIT_TRAP='
  /^[[:space:]]*#/ { next }
  /(^|[;&|({[:space:]])trap[[:space:]]/ && /[[:space:]](EXIT|0)([[:space:]]|$|;)/ {
    if (FILENAME ~ /lib\/(common|at-exit)\.sh$/ && /at_exit_run/) next
    print FILENAME ":" FNR ": " $0
  }
'
# FILE: LAST for a file that calls at_exit and whose last command is not exit.
# A runner adapter is sourced by host-setup.sh, whose own end is the one that
# counts (the test below).
NO_FINAL_EXIT='
  FNR == 1 { if (file != "" && uses && last !~ /^[[:space:]]*exit([[:space:]]|$)/) print file ": " last; file = FILENAME; uses = 0; last = ""; inside = 0 }
  FNR == 1 && FILENAME ~ /runner\/adapters\// { file = ""; nextfile }
  /^# at-exit:start/ { inside = 1 }
  /^# at-exit:end$/ { inside = 0; next }
  inside || /^[[:space:]]*(#|$)/ { next }
  /(^|[;&|({[:space:]])at_exit[[:space:]]/ && !/^[[:space:]]*at_exit\(\)/ { uses = 1 }
  { last = $0 }
  END { if (file != "" && uses && last !~ /^[[:space:]]*exit([[:space:]]|$)/) print file ": " last }
'

tracked_scripts() {
  cd "$REPO_ROOT" || return 1
  # `git ls-files`, not a directory walk: tracked files are exactly this
  # repository, whatever else a smoke run left in the workspace.
  git ls-files -- 'scripts/*.sh' 'plugins/*.sh' 'packages/*.sh'
}

@test "no shell script under scripts/, plugins/ or packages/ sets an EXIT trap of its own" {
  local listed hits
  listed="$(tracked_scripts)"
  # shellcheck disable=SC2086 # one path per word: none has a space
  hits="$(cd "$REPO_ROOT" && awk "$EXIT_TRAP" $listed)"
  [ -z "$hits" ] || fail "bash 3.2 exits 0 when an unset variable stops a script that has an EXIT trap; call at_exit COMMAND (scripts/lib/common.sh) instead, and end the script with exit:
$hits"
}

@test "every shell script that calls at_exit ends with exit" {
  local listed hits
  listed="$(tracked_scripts)"
  # shellcheck disable=SC2086 # one path per word: none has a space
  hits="$(cd "$REPO_ROOT" && awk "$NO_FINAL_EXIT" $listed)"
  [ -z "$hits" ] || fail "at_exit takes a script that ends without exit for one an error stopped; end it with exit:
$hits"
}

@test "the searches catch an EXIT trap and a missing final exit, and let the rest through" {
  local bad
  for bad in "trap 'rm -rf \"\$work\"' EXIT" 'trap cleanup EXIT INT TERM' '  trap "x" 0' 'f() { trap g EXIT; }'; do
    printf '%s\n' "$bad" > "$BATS_TEST_TMPDIR/bad.sh"
    [ -n "$(awk "$EXIT_TRAP" "$BATS_TEST_TMPDIR/bad.sh")" ] || fail "an EXIT trap was not matched: $bad"
  done
  printf '%s\n' '# not `trap cleanup EXIT`: bash 3.2 loses the status' "trap 'kill \$pid' TERM" \
    'at_exit cleanup' 'echo "trap on EXIT"' > "$BATS_TEST_TMPDIR/good.sh"
  [ -z "$(awk "$EXIT_TRAP" "$BATS_TEST_TMPDIR/good.sh")" ] || fail "a line without an EXIT trap was matched: $(awk "$EXIT_TRAP" "$BATS_TEST_TMPDIR/good.sh")"

  printf '%s\n' 'at_exit cleanup' 'main "$@"' '# the end' > "$BATS_TEST_TMPDIR/no-exit.sh"
  printf '%s\n' 'f() { at_exit "rm -f x"; }' 'f' 'exit' '' > "$BATS_TEST_TMPDIR/exit.sh"
  printf '%s\n' 'at_exit() { :; }' 'echo no call' > "$BATS_TEST_TMPDIR/defines.sh"
  printf '%s\n' 'at_exit cleanup' 'exit 0' > "$BATS_TEST_TMPDIR/exit-zero.sh"
  mkdir -p "$BATS_TEST_TMPDIR/runner/adapters"
  printf '%s\n' 'f() { at_exit "rm -f x"; }' > "$BATS_TEST_TMPDIR/runner/adapters/sourced.sh"
  hits="$(awk "$NO_FINAL_EXIT" "$BATS_TEST_TMPDIR/no-exit.sh" "$BATS_TEST_TMPDIR/runner/adapters/sourced.sh" "$BATS_TEST_TMPDIR/exit.sh" "$BATS_TEST_TMPDIR/defines.sh" "$BATS_TEST_TMPDIR/exit-zero.sh")"
  [ "$hits" = "$BATS_TEST_TMPDIR/no-exit.sh: main \"\$@\"" ] || fail "expected only no-exit.sh, by its last command, also with an adapter after it: $hits"
}

@test "host-setup.sh, which sources the runner adapter that calls at_exit, ends with exit" {
  local file last
  for file in scripts/runner/host-setup.sh packages/app-tooling/runner/host-setup.sh; do
    last="$(awk '!/^[[:space:]]*(#|$)/ { last = $0 } END { print last }' "$REPO_ROOT/$file")"
    [ "$last" = exit ] || fail "$file ends with $last, not exit"
  done
}

@test "the plugin's at_exit is common.sh's, line for line" {
  local block='/^# at-exit:start/,/^# at-exit:end$/'
  [ -n "$(sed -n "${block}p" "$REPO_ROOT/scripts/lib/common.sh")" ] || fail "common.sh has no at-exit:start to at-exit:end block"
  [ "$(sed -n "${block}p" "$REPO_ROOT/plugins/store-release/lib/at-exit.sh")" = "$(sed -n "${block}p" "$REPO_ROOT/scripts/lib/common.sh")" ] \
    || fail "plugins/store-release/lib/at-exit.sh differs from scripts/lib/common.sh between at-exit:start and at-exit:end; copy common.sh's lines over"
}

@test "the script remote-setup.sh runs on the machine gets at_exit ahead of it and ends with exit" {
  local file="$REPO_ROOT/scripts/runner/remote-setup.sh" last
  # The machine has no common.sh, and the script calls at_exit.
  grep -q 'declare -f at_exit at_exit_run at_exit_return' "$file" || fail "remote() no longer sends at_exit with the script"
  last="$(awk "/^remote_script='/ { on = 1 } on && /'\$/ { print; exit }" "$file")"
  [ "$last" = "exit'" ] || fail "remote_script ends with $last, not exit"
}
