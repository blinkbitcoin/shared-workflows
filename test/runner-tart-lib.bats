#!/usr/bin/env bats
# Every assertion ends in `|| fail "..."` - see test_helper.bash.
# scripts/runner/tart/lib.sh: the configuration file, the GitHub API path, free
# and used space, the virtual machine lists and each slot's state file, against
# fake tart, df and du on PATH.

load test_helper

setup() {
  LIB="$REPO_ROOT/scripts/runner/tart/lib.sh"
  CONFIG="$BATS_TEST_TMPDIR/home/runner.env"
  mkdir -p "$BATS_TEST_TMPDIR/home"
  cat > "$CONFIG" << 'EOF'
# a comment, and a blank line

RUNNER_URL=https://github.com/example
RUNNER_NAME=mini
RUNNER_LABELS=macos-runner
RUNNER_IMAGE=macos-runner-26.1-20261209-abcdef0
RUNNER_APP_ID=4242
RUNNER_APP_INSTALLATION_ID=7
EOF
  export VMS_JSON="$BATS_TEST_TMPDIR/vms.json"
  cat > "$VMS_JSON" << 'JSON'
[
  {"Name":"slot1-5","Running":false},
  {"Name":"slot2-6","Running":true},
  {"Name":"macos-runner-26.1-20261209-abcdef0","Running":false},
  {"Name":"other","Running":false}
]
JSON
  stub_cmd tart '[ "$1" = list ] || exit 9; [ -z "${TART_FAILS:-}" ] || exit 1; cat "$VMS_JSON"'
}

# in_lib BODY - run BODY in a fresh bash with the library sourced.
in_lib() { run bash -c ": ; source '$LIB'; $1"; }

@test "tart_load_config exports the file's keys, the defaults and the directories under it" {
  in_lib "tart_load_config '$CONFIG'; env | sort"
  [ "$status" -eq 0 ] || fail "load failed: $output"
  for line in RUNNER_URL=https://github.com/example RUNNER_NAME=mini RUNNER_COUNT=2 RUNNER_MIN_FREE_GB=100 \
    RUNNER_PNPM_STORE_CAP_GB=20 RUNNER_COCOAPODS_CAP_GB=10 RUNNER_VM_CPU=6 RUNNER_VM_MEMORY_GB=24 RUNNER_RETRY_SECONDS=300 \
    "RUNNER_HOME=$BATS_TEST_TMPDIR/home" "RUNNER_CACHE_DIR=$BATS_TEST_TMPDIR/home/cache" \
    "RUNNER_STATE_DIR=$BATS_TEST_TMPDIR/home/state" "RUNNER_HOST_KEY=$BATS_TEST_TMPDIR/home/ssh/id_ed25519"; do
    contains "$output" "$line" || fail "$line not exported: $output"
  done
}

@test "tart_load_config takes no key from the environment or an earlier load" {
  sed '/^RUNNER_IMAGE=/d' "$CONFIG" > "$BATS_TEST_TMPDIR/home/no-image.env"
  run env RUNNER_IMAGE=from-environment bash -c ": ; source '$LIB'; tart_load_config '$BATS_TEST_TMPDIR/home/no-image.env'"
  [ "$status" -ne 0 ] || fail "the environment satisfied RUNNER_IMAGE: $output"
  contains "$output" RUNNER_IMAGE || fail "RUNNER_IMAGE not named: $output"
  cp "$CONFIG" "$BATS_TEST_TMPDIR/home/cpu.env"
  echo RUNNER_VM_CPU=3 >> "$BATS_TEST_TMPDIR/home/cpu.env"
  in_lib "tart_load_config '$BATS_TEST_TMPDIR/home/cpu.env'; tart_load_config '$CONFIG'; echo \$RUNNER_VM_CPU"
  [ "$status" -eq 0 ] || fail "reload failed: $output"
  [ "$output" = 6 ] || fail "the earlier load's value lived on instead of the default: $output"
}

@test "tart_load_config keeps a value with an equals sign and never runs it" {
  printf 'RUNNER_LABELS=a=b,$(touch %s/pwned)\n' "$BATS_TEST_TMPDIR" >> "$CONFIG"
  in_lib "tart_load_config '$CONFIG'; echo \"\$RUNNER_LABELS\""
  [ "$status" -eq 0 ] || fail "load failed: $output"
  [[ "$output" == 'a=b,$(touch '* ]] || fail "value altered: $output"
  [ ! -e "$BATS_TEST_TMPDIR/pwned" ] || fail "the value was executed"
}

@test "tart_load_config dies naming every missing key in one error line" {
  echo 'RUNNER_URL=https://github.com/example' > "$CONFIG"
  in_lib "tart_load_config '$CONFIG'"
  [ "$status" -ne 0 ] || fail "should have died"
  [ "$(printf '%s\n' "$output" | grep -c '::error::')" -eq 1 ] || fail "not one error line: $output"
  for key in RUNNER_NAME RUNNER_LABELS RUNNER_IMAGE RUNNER_APP_ID RUNNER_APP_INSTALLATION_ID; do
    contains "$output" "$key" || fail "$key not named: $output"
  done
}

@test "tart_load_config dies on an unknown key, a malformed line, a number that is not one, and no file" {
  cp "$CONFIG" "$BATS_TEST_TMPDIR/home/a.env"
  echo 'RUNNER_TYPO=1' >> "$BATS_TEST_TMPDIR/home/a.env"
  in_lib "tart_load_config '$BATS_TEST_TMPDIR/home/a.env'"
  [ "$status" -ne 0 ] && contains "$output" "unknown key RUNNER_TYPO" || fail "unknown key: $output"
  cp "$CONFIG" "$BATS_TEST_TMPDIR/home/b.env"
  echo 'not a line' >> "$BATS_TEST_TMPDIR/home/b.env"
  in_lib "tart_load_config '$BATS_TEST_TMPDIR/home/b.env'"
  [ "$status" -ne 0 ] && contains "$output" "not a KEY=value line: not a line" || fail "malformed: $output"
  cp "$CONFIG" "$BATS_TEST_TMPDIR/home/c.env"
  echo 'RUNNER_VM_CPU=six' >> "$BATS_TEST_TMPDIR/home/c.env"
  in_lib "tart_load_config '$BATS_TEST_TMPDIR/home/c.env'"
  [ "$status" -ne 0 ] && contains "$output" "RUNNER_VM_CPU must be a non-negative integer (got 'six')" || fail "number: $output"
  in_lib "tart_load_config '$BATS_TEST_TMPDIR/missing.env'"
  [ "$status" -ne 0 ] && contains "$output" "cannot read $BATS_TEST_TMPDIR/missing.env" || fail "missing: $output"
  in_lib "tart_load_config"
  [ "$status" -ne 0 ] && contains "$output" "no configuration file given" || fail "none: $output"
}

@test "tart_github_api names an organisation's or a repository's path, and refuses anything else" {
  in_lib "tart_github_api https://github.com/example; tart_github_api https://github.com/example/app/"
  [ "$status" -eq 0 ] || fail "failed: $output"
  [ "$output" = $'orgs/example\nrepos/example/app' ] || fail "wrong paths: $output"
  in_lib "tart_github_api https://gitlab.com/example"
  [ "$status" -ne 0 ] && contains "$output" "RUNNER_URL must be https://github.com/<organisation>" || fail "accepted: $output"
}

@test "tart_free_gb reads df's last line; it dies on no path, a failing df and a figure that is not one" {
  stub_cmd df 'printf "Filesystem 1024-blocks Used Available Capacity Mounted\n/dev/x 1 1 %s 1%% /\n" "${FREE:-5242880}"'
  in_lib "tart_free_gb /"
  [ "$status" -eq 0 ] && [ "$output" = 5 ] || fail "wrong free space: $output"
  in_lib "tart_free_gb"
  [ "$status" -ne 0 ] && contains "$output" "no path given" || fail "no path: $output"
  FREE=lots in_lib "tart_free_gb /"
  [ "$status" -ne 0 ] && contains "$output" "no free space figure for / (df printed 'lots')" || fail "bad figure: $output"
  stub_cmd df 'exit 1'
  in_lib "tart_free_gb /"
  [ "$status" -ne 0 ] && contains "$output" "df failed on /" || fail "df failure: $output"
}

@test "tart_used_gb is 0 for a missing path, du's figure otherwise, and fails on a figure that is not one" {
  mkdir -p "$BATS_TEST_TMPDIR/cache"
  stub_cmd du 'printf "%s\t%s\n" "${USED:-3145728}" "$2"'
  in_lib "tart_used_gb '$BATS_TEST_TMPDIR/none'; tart_used_gb '$BATS_TEST_TMPDIR/cache'"
  [ "$status" -eq 0 ] && [ "$output" = $'0\n3' ] || fail "wrong sizes: $output"
  USED=x in_lib "tart_used_gb '$BATS_TEST_TMPDIR/cache'"
  [ "$status" -ne 0 ] || fail "accepted a figure that is not one: $output"
}

@test "tart_vm_names filters all, one slot's, every slot's, the stopped and running ones, and the images" {
  in_lib "for f in all slot1 slot2 slots stopped-slots running-slots images; do printf '%s: %s\n' \$f \"\$(tart_vm_names \$f | paste -sd, -)\"; done"
  [ "$status" -eq 0 ] || fail "failed: $output"
  expected="all: slot1-5,slot2-6,macos-runner-26.1-20261209-abcdef0,other
slot1: slot1-5
slot2: slot2-6
slots: slot1-5,slot2-6
stopped-slots: slot1-5
running-slots: slot2-6
images: macos-runner-26.1-20261209-abcdef0"
  [ "$output" = "$expected" ] || fail "wrong lists: $output"
}

@test "tart_vm_names fails when tart fails or prints no JSON" {
  TART_FAILS=1 in_lib "tart_vm_names all"
  [ "$status" -ne 0 ] || fail "a failing tart passed: $output"
  echo 'not json' > "$VMS_JSON"
  in_lib "tart_vm_names all"
  [ "$status" -eq 2 ] || fail "not JSON passed with $status: $output"
}

@test "the state file holds the process and the machine, and only a live process's machine counts" {
  in_lib "export RUNNER_STATE_DIR='$BATS_TEST_TMPDIR/state'; tart_state_write 1 slot1-9; cat \$RUNNER_STATE_DIR/slot1"
  [ "$status" -eq 0 ] && [[ "$output" =~ ^pid=[0-9]+\ vm=slot1-9$ ]] || fail "wrong state: $output"
  mkdir -p "$BATS_TEST_TMPDIR/state"
  printf 'pid=%s vm=slot1-live\n' "$$" > "$BATS_TEST_TMPDIR/state/slot1"
  # A pid that is dead for certain: a process started here and reaped.
  sleep 0 &
  dead=$!
  wait "$dead"
  printf 'pid=%s vm=slot2-dead\n' "$dead" > "$BATS_TEST_TMPDIR/state/slot2"
  in_lib "export RUNNER_STATE_DIR='$BATS_TEST_TMPDIR/state'; tart_state_live_vms"
  [ "$status" -eq 0 ] && [ "$output" = slot1-live ] || fail "wrong live machines: $output"
  in_lib "export RUNNER_STATE_DIR='$BATS_TEST_TMPDIR/state'; tart_state_clear 1; ls \$RUNNER_STATE_DIR"
  [ "$output" = slot2 ] || fail "not cleared: $output"
}

@test "tart_state_write dies on no machine and on a state directory it cannot make" {
  in_lib "export RUNNER_STATE_DIR='$BATS_TEST_TMPDIR/state'; tart_state_write 1"
  [ "$status" -ne 0 ] && contains "$output" "no virtual machine name given" || fail "no machine: $output"
  : > "$BATS_TEST_TMPDIR/file"
  in_lib "export RUNNER_STATE_DIR='$BATS_TEST_TMPDIR/file/state'; tart_state_write 1 slot1-1"
  [ "$status" -ne 0 ] && contains "$output" "cannot create $BATS_TEST_TMPDIR/file/state" || fail "no directory: $output"
  mkdir -p "$BATS_TEST_TMPDIR/state/slot2"
  in_lib "export RUNNER_STATE_DIR='$BATS_TEST_TMPDIR/state'; tart_state_write 2 slot2-1"
  [ "$status" -ne 0 ] && contains "$output" "cannot write $BATS_TEST_TMPDIR/state/slot2" || fail "unwritable: $output"
}

@test "tart_any_slot_busy: 0 for a live state file or a running slot, 1 for neither, 2 when tart fails" {
  mkdir -p "$BATS_TEST_TMPDIR/state"
  in_lib "export RUNNER_STATE_DIR='$BATS_TEST_TMPDIR/state'; tart_any_slot_busy"
  [ "$status" -eq 0 ] || fail "a running slot machine was not busy: $status"
  printf '[{"Name":"slot1-1","Running":false}]' > "$VMS_JSON"
  in_lib "export RUNNER_STATE_DIR='$BATS_TEST_TMPDIR/state'; tart_any_slot_busy"
  [ "$status" -eq 1 ] || fail "idle was $status"
  printf 'pid=%s vm=slot1-1\n' "$$" > "$BATS_TEST_TMPDIR/state/slot1"
  in_lib "export RUNNER_STATE_DIR='$BATS_TEST_TMPDIR/state'; tart_any_slot_busy"
  [ "$status" -eq 0 ] || fail "a live state file was not busy: $status"
  rm "$BATS_TEST_TMPDIR/state/slot1"
  TART_FAILS=1 in_lib "export RUNNER_STATE_DIR='$BATS_TEST_TMPDIR/state'; tart_any_slot_busy"
  [ "$status" -eq 2 ] || fail "undecided was $status"
  in_lib "unset RUNNER_STATE_DIR; tart_any_slot_busy"
  [ "$status" -ne 0 ] || fail "no state directory passed"
}

@test "tart_vm_name is unique per slot, process and iteration, and refuses a bad slot or iteration" {
  in_lib "tart_vm_name 2 7"
  [ "$status" -eq 0 ] && [[ "$output" =~ ^slot2-[0-9]+-[0-9]+-7$ ]] || fail "wrong name: $output"
  in_lib "tart_vm_name 3 1"
  [ "$status" -ne 0 ] && contains "$output" "slot must be 1 or 2, got '3'" || fail "slot 3: $output"
  in_lib "tart_vm_name 1 x"
  [ "$status" -ne 0 ] && contains "$output" "ITERATION must be a whole number, got 'x'" || fail "iteration: $output"
}

@test "sourced after common.sh and setup/lib.sh, it keeps their die" {
  run bash -c ": ; source '$REPO_ROOT/scripts/lib/common.sh'; source '$REPO_ROOT/scripts/setup/lib.sh'; source '$LIB'; tart_require_slot 9"
  [ "$status" -ne 0 ] || fail "passed"
  contains "$output" "FAIL  slot must be 1 or 2" || fail "setup/lib.sh's die was replaced: $output"
}
