#!/usr/bin/env bats
# Every assertion ends in `|| fail "..."` - see test_helper.bash.
#
# scripts/e2e/ios-maestro.sh: the Maestro suite on the picked simulator, retried
# once unless it hung, and green only when the junit report shows flows ran.
# maestro is a fake: it records each call, writes a junit report with
# MAESTRO_TESTS flows, and exits with the next status in MAESTRO_STATUSES.
load test_helper

setup() {
  # The ports are the job's own: a runner's .env (WORKFLOWS_PORT_OFFSET) or a
  # developer's shell must not move the ports these tests assert.
  unset WORKFLOWS_PORT_OFFSET WORKFLOWS_METRO_PORT WORKFLOWS_MOCK_API_PORT WORKFLOWS_PORTS_RESOLVED
  export GITHUB_WORKSPACE="$BATS_TEST_TMPDIR/app" WORKING_DIRECTORY=.
  export WORKFLOWS_OUT="$BATS_TEST_TMPDIR/out"
  export HOME="$BATS_TEST_TMPDIR/home"
  export WORKFLOWS_SIM_UDID=SIM-1 WORKFLOWS_APP_ID=com.example.app
  mkdir -p "$GITHUB_WORKSPACE/.maestro" "$HOME"
  bin="$BATS_TEST_TMPDIR/bin"
  mkdir -p "$bin"
  CALLS="$BATS_TEST_TMPDIR/calls"
  export CALLS
  : > "$CALLS"
  cat > "$bin/maestro" <<'STUB'
#!/usr/bin/env bash
printf 'maestro %s\n' "$*" >> "$CALLS"
n=$(grep -c '^maestro ' "$CALLS")
set -- "$@" ""
out=""
while [ "$#" -gt 1 ]; do [ "$1" = --output ] && out="$2"; shift; done
[ -n "$out" ] && printf '<testsuites tests="%s"/>\n' "${MAESTRO_TESTS:-3}" > "$out"
read -r -a statuses <<< "${MAESTRO_STATUSES:-0}"
exit "${statuses[$((n - 1))]:-0}"
STUB
  chmod +x "$bin/maestro"
  export PATH="$bin:/usr/bin:/bin"
}

suite() { run bash "$REPO_ROOT/scripts/e2e/ios-maestro.sh"; }

@test "runs the flows on the picked simulator with the app id, debug output and a junit report" {
  suite
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(cat "$CALLS")" = "maestro test .maestro --platform ios --udid SIM-1 -e APP_ID=com.example.app -e WORKFLOWS_MOCK_API_PORT=8082 -e WORKFLOWS_METRO_PORT=8081 --debug-output $WORKFLOWS_OUT/maestro --flatten-debug-output --format junit --output $WORKFLOWS_OUT/maestro/junit.xml" ] \
    || fail "calls: $(cat "$CALLS")"
  contains "$output" "iOS: Maestro ran 3 flow(s)" || fail "output: $output"
}

@test "passes the flows' config.yaml and the tag filters when there are any" {
  touch "$GITHUB_WORKSPACE/.maestro/config.yaml"
  WORKFLOWS_MAESTRO_INCLUDE_TAGS=smoke WORKFLOWS_MAESTRO_EXCLUDE_TAGS=slow suite
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  calls="$(cat "$CALLS")"
  contains "$calls" "--config .maestro/config.yaml" || fail "calls: $calls"
  contains "$calls" "--include-tags smoke --exclude-tags slow" || fail "calls: $calls"
}

@test "a failed suite is rerun once, and the rerun's green counts" {
  MAESTRO_STATUSES="1 0" suite
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(grep -c '^maestro ' "$CALLS")" -eq 2 ] || fail "calls: $(cat "$CALLS")"
  contains "$output" "Maestro suite failed (status 1) - rerunning the suite once" || fail "output: $output"
}

@test "a suite that fails twice fails with the rerun's status" {
  MAESTRO_STATUSES="1 2" suite
  [ "$status" -eq 2 ] || fail "expected 2, got $status: $output"
}

@test "a hung suite (124) is not rerun" {
  MAESTRO_STATUSES=124 suite
  [ "$status" -eq 124 ] || fail "expected 124, got $status: $output"
  [ "$(grep -c '^maestro ' "$CALLS")" -eq 1 ] || fail "reran a hung suite: $(cat "$CALLS")"
}

@test "a green suite that ran no flows fails" {
  MAESTRO_TESTS=0 suite
  [ "$status" -ne 0 ] || fail "passed with no flows: $output"
  contains "$output" "Maestro exited 0 but ran 0 flows" || fail "output: $output"
}

@test "the setup hook runs before the suite and the teardown hook after it" {
  printf 'echo setup >> "$CALLS"\n' > "$GITHUB_WORKSPACE/up.sh"
  printf 'echo teardown >> "$CALLS"\n' > "$GITHUB_WORKSPACE/down.sh"
  WORKFLOWS_E2E_SETUP_SCRIPT=up.sh WORKFLOWS_E2E_TEARDOWN_SCRIPT=down.sh suite
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(sed 's/ .*//' "$CALLS" | tr '\n' ' ')" = "setup maestro teardown " ] || fail "order: $(cat "$CALLS")"
}

@test "a failing setup hook stops before the suite, and teardown still runs" {
  printf 'exit 1\n' > "$GITHUB_WORKSPACE/up.sh"
  printf 'echo teardown >> "$CALLS"\n' > "$GITHUB_WORKSPACE/down.sh"
  WORKFLOWS_E2E_SETUP_SCRIPT=up.sh WORKFLOWS_E2E_TEARDOWN_SCRIPT=down.sh suite
  [ "$status" -ne 0 ] || fail "ran after a failed setup: $output"
  contains "$output" "WORKFLOWS_E2E_SETUP_SCRIPT failed" || fail "output: $output"
  [ "$(cat "$CALLS")" = "teardown" ] || fail "calls: $(cat "$CALLS")"
}

@test "no flows directory fails, naming it" {
  rmdir "$GITHUB_WORKSPACE/.maestro"
  suite
  [ "$status" -ne 0 ] || fail "ran without flows: $output"
  contains "$output" "no flows directory at" || fail "output: $output"
  [ ! -s "$CALLS" ] || fail "ran anyway: $(cat "$CALLS")"
}

@test "a driver startup timeout at or over the suite bound fails before the suite" {
  MAESTRO_DRIVER_STARTUP_TIMEOUT=600000 suite
  [ "$status" -ne 0 ] || fail "accepted a timeout over the bound: $output"
  contains "$output" "is not below the suite bound" || fail "output: $output"
  [ ! -s "$CALLS" ] || fail "ran anyway: $(cat "$CALLS")"
}

@test "no maestro anywhere is named" {
  rm "$bin/maestro"
  suite
  [ "$status" -ne 0 ] || fail "ran without maestro: $output"
  contains "$output" "missing command: maestro" || fail "output: $output"
}

@test "finds maestro in ~/.maestro/bin, where its installer puts it" {
  mkdir -p "$HOME/.maestro/bin"
  mv "$bin/maestro" "$HOME/.maestro/bin/maestro"
  suite
  [ "$status" -eq 0 ] || fail "exited $status: $output"
}

@test "a maestro on PATH wins over a stale one in ~/.maestro/bin" {
  mkdir -p "$HOME/.maestro/bin"
  printf '#!/usr/bin/env bash\nprintf "stale-maestro %%s\\n" "$*" >> "$CALLS"\nexit 1\n' > "$HOME/.maestro/bin/maestro"
  chmod +x "$HOME/.maestro/bin/maestro"
  suite
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  ! grep -q '^stale-maestro' "$CALLS" || fail "ran the copy in ~/.maestro/bin: $(cat "$CALLS")"
}

@test "the caller's arguments go to maestro test last, after every flag the script sets" {
  run bash "$REPO_ROOT/scripts/e2e/ios-maestro.sh" --include-tags smoke
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(cat "$CALLS")" = "maestro test .maestro --platform ios --udid SIM-1 -e APP_ID=com.example.app -e WORKFLOWS_MOCK_API_PORT=8082 -e WORKFLOWS_METRO_PORT=8081 --debug-output $WORKFLOWS_OUT/maestro --flatten-debug-output --format junit --output $WORKFLOWS_OUT/maestro/junit.xml --include-tags smoke" ] \
    || fail "calls: $(cat "$CALLS")"
}

@test "without WORKFLOWS_SIM_UDID, the simulator ios-simulator.sh pick remembered is addressed" {
  unset WORKFLOWS_SIM_UDID
  mkdir -p "$WORKFLOWS_OUT"
  printf 'SIM-PICKED\n' > "$WORKFLOWS_OUT/sim-udid"
  suite
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$(cat "$CALLS")" "maestro test .maestro --platform ios --udid SIM-PICKED -e APP_ID=com.example.app " || fail "calls: $(cat "$CALLS")"
}

@test "maestro runs with its analytics off" {
  cat > "$bin/maestro" <<'STUB'
#!/usr/bin/env bash
printf 'analytics-off=%s\n' "${MAESTRO_CLI_NO_ANALYTICS:-}" >> "$CALLS"
set -- "$@" ""
out=""
while [ "$#" -gt 1 ]; do [ "$1" = --output ] && out="$2"; shift; done
[ -n "$out" ] && printf '<testsuites tests="1"/>\n' > "$out"
exit 0
STUB
  chmod +x "$bin/maestro"
  suite
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  grep -qx 'analytics-off=1' "$CALLS" || fail "calls: $(cat "$CALLS")"
}
