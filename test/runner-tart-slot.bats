#!/usr/bin/env bats
# Every assertion ends in `|| fail "..."` - see test_helper.bash.
# scripts/runner/tart/slot.sh: the slot loop (recover, gate, with the cleaner
# run for low disk or for a shared cache over its cap, register, clone,
# boot, job, cleanup), its signals, its log, its configuration reloads and a
# malformed pause or timeout from the environment,
# against fake tart, ssh, df and du on PATH, and stub github-app.sh and
# disk-clean.sh in TART_SCRIPTS_DIR.

load test_helper

JIT=JIT-SECRET-c2VjcmV0

setup() {
  SCRIPT="$REPO_ROOT/scripts/runner/tart/slot.sh"
  HOME_DIR="$BATS_TEST_TMPDIR/home"
  CONFIG="$HOME_DIR/runner.env"
  mkdir -p "$HOME_DIR"
  cat > "$CONFIG" << 'EOF'
RUNNER_URL=https://github.com/example
RUNNER_NAME=mini
RUNNER_LABELS=macos-runner
RUNNER_IMAGE=macos-runner-image
RUNNER_APP_ID=4242
RUNNER_APP_INSTALLATION_ID=7
RUNNER_RETRY_SECONDS=0
EOF
  export RUNNER_CACHE_DIR="$HOME_DIR/cache" RUNNER_STATE_DIR="$HOME_DIR/state" RUNNER_HOST_KEY="$HOME_DIR/ssh/id_ed25519"
  mkdir -p "$RUNNER_CACHE_DIR"
  export RUNNER_SLEEP_SECONDS=0
  # Set and empty: the slot's output stays on stdout, where `run` reads it.
  export RUNNER_LOG_DIR=""
  export ORDER="$BATS_TEST_TMPDIR/order.log" VMS_JSON="$BATS_TEST_TMPDIR/vms.json"
  export FREE_FILE="$BATS_TEST_TMPDIR/free-kib" SSH_STDIN="$BATS_TEST_TMPDIR/ssh-stdin"
  export IP_STATUS=0 SSH_STATUS=0 JIT_STATUS=0 SSH_HANG=0 JIT
  # IP_MODE: empty or hang; RUN_MODE: hang (honours TERM) or deaf (ignores it);
  # STOP_STATUS, SET_STATUS, DELETE_STATUS: the fake tart's exit for each.
  export IP_MODE="" RUN_MODE="" STOP_STATUS=0 SET_STATUS=0 DELETE_STATUS=0
  # PROBE_FAILS: how many sshd readiness probes fail before one succeeds.
  export PROBE_FAILS=0 RUNNER_SSH_READY_SECONDS=10 RUNNER_STOP_TIMEOUT_SECONDS=1
  : > "$ORDER"
  printf '[]\n' > "$VMS_JSON"
  free_gb 200
  stub_cmd tart - << 'BODY'
case "$1" in
  list) cat "$VMS_JSON" ;;
  ip)
    echo "tart ip" >> "$ORDER"
    [ "$IP_STATUS" -eq 0 ] || exit "$IP_STATUS"
    case "$IP_MODE" in
      empty) exit 0 ;;
      hang) echo $$ > "$BATS_TEST_TMPDIR/ip-pid"; exec sleep 30 ;;
    esac
    echo 192.168.64.9
    ;;
  run)
    echo "tart run $2" >> "$ORDER"
    echo $$ > "$BATS_TEST_TMPDIR/run-pid"
    case "$RUN_MODE" in
      hang) exec sleep 30 ;;
      deaf) trap '' TERM; exec sleep 30 ;;
    esac
    ;;
  stop) echo "tart stop $2" >> "$ORDER"; exit "$STOP_STATUS" ;;
  set) echo "tart set $2" >> "$ORDER"; exit "$SET_STATUS" ;;
  delete)
    echo "tart delete $2" >> "$ORDER"
    # DELETE_WAITS: hold the delete until the test releases it.
    while [ -n "${DELETE_WAITS:-}" ] && [ ! -e "$BATS_TEST_TMPDIR/release-delete" ]; do sleep 0.1; done
    exit "$DELETE_STATUS" ;;
  clone) echo "tart clone $3" >> "$ORDER"; [ -z "${CLONE_SECONDS:-}" ] || { echo $$ > "$BATS_TEST_TMPDIR/clone-pid"; sleep "$CLONE_SECONDS"; }; [ ! -e "$RUNNER_STATE_DIR/slot${3:4:1}" ] || cp "$RUNNER_STATE_DIR/slot${3:4:1}" "$BATS_TEST_TMPDIR/state-at-clone" ;;
  *) echo "tart $1 ${2:-}" >> "$ORDER" ;;
esac
BODY
  stub_cmd ssh - << 'BODY'
if [ "${*: -1}" = true ]; then
  echo ssh-probe >> "$ORDER"
  [ "$(grep -c '^ssh-probe$' "$ORDER")" -gt "$PROBE_FAILS" ] || exit 255
  exit 0
fi
# The mount (no configuration line first) and then the job; MOUNT_STATUS and
# MOUNT_ERROR are the mount's exit and stderr.
input="$(cat)"
if [ "${input%%$'\n'*}" != "read -r jit" ]; then
  echo ssh-mount >> "$ORDER"
  printf '%s\n' "$input" > "$SSH_STDIN.mount"
  [ -z "${MOUNT_ERROR:-}" ] || printf '%s\n' "$MOUNT_ERROR" >&2
  exit "${MOUNT_STATUS:-0}"
fi
echo ssh >> "$ORDER"
printf '%s\n' "$input" > "$SSH_STDIN"
[ "$SSH_HANG" -eq 0 ] || exec sleep 30
exit "$SSH_STATUS"
BODY
  stub_cmd df 'printf "Filesystem 1024-blocks Used Available Capacity Mounted\n/dev/x 1 1 %s 1%% /\n" "$(cat "$FREE_FILE")"'
  stub_cmd du 'printf "%s\t%s\n" "$((3 * 1048576 + 5))" "$2"'
  export TART_SCRIPTS_DIR="$BATS_TEST_TMPDIR/scripts"
  export RUNNER_SHARED_SCRIPTS_DIR="$BATS_TEST_TMPDIR/shared"
  mkdir -p "$TART_SCRIPTS_DIR" "$RUNNER_SHARED_SCRIPTS_DIR"
  # Called through bash, so plain files: no mode, no fresh executable.
  # JIT_ERROR: what it prints on stderr when JIT_STATUS fails it.
  export JIT_ERROR="::error::minting the App token failed: HTTP 401: Bad credentials"
  printf '%s\n' 'echo "github-app $*" >> "$ORDER"' \
    '[ "$JIT_STATUS" -eq 0 ] || { [ -z "$JIT_ERROR" ] || printf "a retry note\n%s\n\n" "$JIT_ERROR" >&2; exit "$JIT_STATUS"; }' \
    'echo "$JIT"' > "$RUNNER_SHARED_SCRIPTS_DIR/github-app.sh"
  printf '%s\n' 'echo "disk-clean $*" >> "$ORDER"' '[ ! -e "$RUNNER_STATE_DIR"/slot1 ] && [ ! -e "$RUNNER_STATE_DIR"/slot2 ] || echo "state during clean" >> "$ORDER"' '[ -z "${CLEAN_FREES:-}" ] || echo "$CLEAN_FREES" > "$FREE_FILE"' 'echo "free: 1 GB"' \
    > "$TART_SCRIPTS_DIR/disk-clean.sh"
}

# free_gb N - the fake df reports N GiB available.
free_gb() { echo "$(($1 * 1048576))" > "$FREE_FILE"; }
vm() { printf '{"Source":"local","Name":"%s","Running":%s}' "$1" "$2"; }
order() { cat "$ORDER"; }
two_jobs() { [ "$(grep -c '^ssh$' "$ORDER")" -ge 2 ]; }
# gone FILE - the process whose pid FILE holds has exited. A missing or empty
# FILE fails: the process never started, which proves nothing about its end.
gone() {
  local pid
  pid="$(cat "$1" 2> /dev/null)" || pid=""
  if [ -z "$pid" ]; then
    fail "no pid in $1: the process it should name never started"
    return 1
  fi
  if kill -0 "$pid" 2> /dev/null; then return 1; fi
}
# no_jit_in_arguments - the just-in-time configuration is in no fake's argv.
no_jit_in_arguments() {
  local log
  for log in "$BATS_TEST_TMPDIR"/stub-calls/*.log "$ORDER"; do
    if grep -q "$JIT" "$log"; then
      fail "the configuration is in the arguments in $log: $(cat "$log")"
      return 1
    fi
  done
}

@test "the happy path clones, sets, runs, waits for the IP, runs the job over ssh, stops and deletes" {
  run bash "$SCRIPT" 1 --once --config "$CONFIG"
  [ "$status" -eq 0 ] || fail "failed: $output"
  expected="github-app --config $CONFIG jit mini-slot1-"
  [[ "$(order)" == *"$expected"* ]] || fail "no github-app call named for the host: $(order)"
  # tart run is a background process: its line may land after tart ip's, so it
  # is held only to come after the set and before the stop.
  steps="$(grep -v '^github-app\|^tart run' "$ORDER" | awk '{ print $1 " " $2 }' | paste -sd, -)"
  [ "$steps" = "tart clone,tart set,tart ip,ssh-probe ,ssh-mount ,ssh ,tart stop,tart delete" ] || fail "wrong order: $steps"
  line_of() { grep -n "^$1" "$ORDER" | head -n 1 | cut -d: -f1; }
  [ "$(line_of 'tart set')" -lt "$(line_of 'tart run')" ] && [ "$(line_of 'tart run')" -lt "$(line_of 'tart stop')" ] ||
    fail "tart run out of place: $(order)"
  [ ! -e "$RUNNER_STATE_DIR/slot1" ] || fail "state file left: $(cat "$RUNNER_STATE_DIR/slot1")"
  grep -q "^pid=[0-9]* vm=slot1-" "$BATS_TEST_TMPDIR/state-at-clone" || fail "no state file when the clone ran"
  no_jit_in_arguments || fail "configuration leaked"
  [ "$(head -n 2 "$SSH_STDIN" | tail -n 1)" = "$JIT" ] || fail "configuration not on ssh stdin: $(cat "$SSH_STDIN")"
  grep -q 'mount_virtiofs runner-cache /opt/runner-cache' "$SSH_STDIN.mount" || fail "no cache mount: $(cat "$SSH_STDIN.mount")"
  ! grep -q "$JIT" "$SSH_STDIN.mount" || fail "the configuration went to the mount"
  [ "$(head -n 1 "$SSH_STDIN")" = "read -r jit" ] || fail "the first line does not read the configuration: $(cat "$SSH_STDIN")"
  grep -q 'exec ./run.sh --jitconfig "\$jit"' "$SSH_STDIN" || fail "no run.sh: $(cat "$SSH_STDIN")"
  grep -q 'touch "\$dir/.writable"' "$SSH_STDIN.mount" || fail "no check that the cache is writable: $(cat "$SSH_STDIN.mount")"
  grep -q '^succeeded [0-9-]*T[0-9:]*Z slot1-' "$RUNNER_STATE_DIR/slot1.last" || fail "no last result: $(cat "$RUNNER_STATE_DIR/slot1.last")"
  grep -qx 'ready [0-9-]*T[0-9:]*Z slot1-[0-9-]*' "$RUNNER_STATE_DIR/slot1.ready" || fail "no ready record: $(cat "$RUNNER_STATE_DIR/slot1.ready")"
  grep -qx 'ok [0-9]\{4\}-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9]Z' "$RUNNER_STATE_DIR/slot1.last-register" ||
    fail "no registration recorded: $(cat "$RUNNER_STATE_DIR/slot1.last-register")"
  ! grep -rq "$JIT" "$RUNNER_STATE_DIR" || fail "the configuration is in a state file: $(grep -rl "$JIT" "$RUNNER_STATE_DIR")"
  tart_calls="$(stub_calls tart)"
  [[ "$tart_calls" == *"set slot1-"*" --cpu 6 --memory 24576"* ]] || fail "wrong set: $tart_calls"
  [[ "$tart_calls" == *"clone macos-runner-image slot1-"* ]] || fail "wrong clone: $tart_calls"
  # Unnamed, so Tart shares the directory itself under the tag, not a
  # directory of shares (Run.swift, VZSingleDirectoryShare).
  [[ "$tart_calls" == *"--no-graphics --dir $RUNNER_CACHE_DIR:tag=runner-cache"* ]] || fail "wrong run: $tart_calls"
  [[ "$tart_calls" == *"ip slot1-"*" --wait 180"* ]] || fail "wrong ip: $tart_calls"
  ssh_calls="$(stub_calls ssh)"
  [[ "$ssh_calls" == *"-i $RUNNER_HOST_KEY "*"BatchMode=yes -o ConnectTimeout=10 -o ServerAliveInterval=30 -o ServerAliveCountMax=6 admin@192.168.64.9 true"* ]] || fail "wrong probe: $ssh_calls"
  [[ "$ssh_calls" == *"-i $RUNNER_HOST_KEY "*"BatchMode=yes -o ConnectTimeout=10 -o ServerAliveInterval=30 -o ServerAliveCountMax=6 admin@192.168.64.9 bash -s"* ]] || fail "wrong ssh: $ssh_calls"
  for phase in Recover Gate "Shared cache" Register Clone Boot Mount Job Cleanup; do
    traced "$output" "$phase" || fail "phase $phase not traced: $output"
  done
}

@test "a leftover virtual machine of the slot is deleted before the clone" {
  printf '[%s,%s]\n' "$(vm slot1-9 false)" "$(vm slot2-4 true)" > "$VMS_JSON"
  mkdir -p "$RUNNER_STATE_DIR"
  printf 'pid=1 vm=slot1-9\n' > "$RUNNER_STATE_DIR/slot1"
  run bash "$SCRIPT" 1 --once --config "$CONFIG"
  [ "$status" -eq 0 ] || fail "failed: $output"
  first="$(grep '^tart' "$ORDER" | head -n 2 | paste -sd, -)"
  [ "$first" = "tart stop slot1-9,tart delete slot1-9" ] || fail "leftover not deleted first: $(order)"
  ! grep -q 'slot2-4' "$ORDER" || fail "another slot's VM touched: $(order)"
}

@test "a leftover that cannot be deleted blocks the job" {
  printf '[%s]\n' "$(vm slot1-9 false)" > "$VMS_JSON"
  stub_cmd tart - << 'BODY'
case "$1" in
  list) cat "$VMS_JSON" ;;
  delete) echo "tart delete $2" >> "$ORDER"; exit 1 ;;
  *) echo "tart $1 ${2:-}" >> "$ORDER" ;;
esac
BODY
  run bash "$SCRIPT" 1 --once --config "$CONFIG"
  [ "$status" -eq 1 ] || fail "expected 1, got $status: $output"
  [[ "$output" == *"could not delete slot1-9"* ]] || fail "no message: $output"
  ! grep -q 'clone\|github-app' "$ORDER" || fail "went on: $(order)"
}

@test "a failing tart list is retried, not a crash" {
  stub_cmd tart 'exit 1'
  run bash "$SCRIPT" 1 --once --config "$CONFIG"
  [ "$status" -eq 1 ] || fail "expected 1, got $status: $output"
  [[ "$output" == *"slot 1: could not list its virtual machines"* ]] || fail "no message: $output"
  ! grep -q 'github-app' "$ORDER" || fail "went on: $(order)"
}

@test "low disk that the cleaner cannot fix takes no job and says so" {
  free_gb 40
  run bash "$SCRIPT" 2 --once --config "$CONFIG"
  [ "$status" -eq 1 ] || fail "expected 1, got $status: $output"
  grep -q "^disk-clean --config $CONFIG$" "$ORDER" || fail "cleaner not run: $(order)"
  ! grep -q 'clone\|github-app' "$ORDER" || fail "took a job: $(order)"
  [[ "$output" == *"::error::slot 2: 40 GB free, below 100: not taking a job"* ]] || fail "no error line: $output"
  [ "$(cat "$RUNNER_STATE_DIR/slot2.waiting")" = "low disk: 40 GB free" ] || fail "no waiting reason recorded"
  [ ! -e "$RUNNER_STATE_DIR/slot2" ] || fail "a waiting slot holds a state file: $(cat "$RUNNER_STATE_DIR/slot2")"
}

@test "low disk that the cleaner fixes runs the job and clears the waiting reason" {
  mkdir -p "$RUNNER_STATE_DIR"
  # A state file a crash left: Recover clears it before the cleaner runs.
  printf 'pid=%s vm=slot1-7\n' "$$" > "$RUNNER_STATE_DIR/slot1"
  echo "low disk" > "$RUNNER_STATE_DIR/slot1.waiting"
  free_gb 40
  export CLEAN_FREES=$((150 * 1048576))
  run bash "$SCRIPT" 1 --once --config "$CONFIG"
  [ "$status" -eq 0 ] || fail "failed: $output"
  grep -q '^disk-clean' "$ORDER" || fail "cleaner not run: $(order)"
  grep -q '^ssh$' "$ORDER" || fail "no job: $(order)"
  ! grep -q 'state during clean' "$ORDER" || fail "the slot held a state file while disk-clean.sh ran"
  [ ! -e "$RUNNER_STATE_DIR/slot1" ] || fail "state left: $(cat "$RUNNER_STATE_DIR/slot1")"
  [ ! -e "$RUNNER_STATE_DIR/slot1.waiting" ] || fail "waiting reason left"
}

# Each slot holds a claim from its clone until its job ends, and waits for a
# job inside its machine, so the hourly cleaner nearly always finds one busy
# and defers the caps. The slot asks for them itself at its Gate, unclaimed.
@test "a shared cache over its cap runs disk-clean.sh at the Gate, before the claim; one under it does not" {
  mkdir -p "$RUNNER_CACHE_DIR/pnpm-store" "$RUNNER_CACHE_DIR/cocoapods"
  # The fake du reports 3 GB for each.
  echo RUNNER_PNPM_STORE_CAP_GB=2 >> "$CONFIG"
  run bash "$SCRIPT" 1 --once --config "$CONFIG"
  [ "$status" -eq 0 ] || fail "failed: $output"
  grep -q "^disk-clean --config $CONFIG$" "$ORDER" || fail "the cleaner did not run for the cap: $(order)"
  ! grep -q 'state during clean' "$ORDER" || fail "the slot held a claim while disk-clean.sh ran"
  [[ "$output" == *"a shared cache is over its cap: disk-clean.sh empties it once no slot holds a machine"* ]] || fail "no line: $output"
  grep -q '^ssh$' "$ORDER" || fail "no job after the cleaning: $(order)"
  : > "$ORDER"
  sed -i.bak 's/^RUNNER_PNPM_STORE_CAP_GB=2$/RUNNER_COCOAPODS_CAP_GB=2/' "$CONFIG"
  run bash "$SCRIPT" 1 --once --config "$CONFIG"
  grep -q '^disk-clean' "$ORDER" || fail "the cleaner did not run for the CocoaPods cap: $(order)"
  : > "$ORDER"
  sed -i.bak '/^RUNNER_COCOAPODS_CAP_GB=/d' "$CONFIG"
  run bash "$SCRIPT" 1 --once --config "$CONFIG"
  [ "$status" -eq 0 ] || fail "failed: $output"
  ! grep -q '^disk-clean' "$ORDER" || fail "the cleaner ran with every cache under its cap: $(order)"
  # du failing is no reason to clean: the hourly cleaner names it.
  echo RUNNER_PNPM_STORE_CAP_GB=2 >> "$CONFIG"
  stub_cmd du 'exit 1'
  run bash "$SCRIPT" 1 --once --config "$CONFIG"
  [ "$status" -eq 0 ] || fail "failed: $output"
  ! grep -q '^disk-clean' "$ORDER" || fail "the cleaner ran on an unmeasured cache: $(order)"
}

@test "a failing df takes no job" {
  stub_cmd df 'exit 1'
  run bash "$SCRIPT" 1 --once --config "$CONFIG"
  [ "$status" -eq 1 ] || fail "expected 1, got $status: $output"
  [[ "$output" == *"slot 1: could not read the free space"* ]] || fail "no message: $output"
  ! grep -q 'github-app' "$ORDER" || fail "went on: $(order)"
}

@test "a df that fails after the cleaning takes no job, and the cleaning ran" {
  free_gb 40
  stub_cmd df '[ "$(wc -l < "$BATS_TEST_TMPDIR/stub-calls/df.log")" -le 1 ] || exit 1
printf "Filesystem 1024-blocks Used Available Capacity Mounted\n/dev/x 1 1 %s 1%% /\n" "$(cat "$FREE_FILE")"'
  run bash "$SCRIPT" 1 --once --config "$CONFIG"
  [ "$status" -eq 1 ] || fail "expected 1, got $status: $output"
  grep -q '^disk-clean' "$ORDER" || fail "cleaner not run: $(order)"
  [[ "$output" == *"slot 1: could not read the free space"* ]] || fail "no message: $output"
  ! grep -q 'github-app' "$ORDER" || fail "went on: $(order)"
  [ ! -e "$RUNNER_STATE_DIR/slot1" ] || fail "state left"
}

@test "a log directory that cannot be created stops the slot naming it" {
  : > "$BATS_TEST_TMPDIR/not-a-directory"
  RUNNER_LOG_DIR="$BATS_TEST_TMPDIR/not-a-directory/logs" run bash "$SCRIPT" 1 --once --config "$CONFIG"
  [ "$status" -eq 1 ] || fail "expected 1, got $status: $output"
  [[ "$output" == *"slot 1: cannot create $BATS_TEST_TMPDIR/not-a-directory/logs"* ]] || fail "no message: $output"
  [ ! -s "$ORDER" ] || fail "went on: $(order)"
}

@test "a state directory that cannot be created stops the slot naming it" {
  # The configuration puts the state under its own directory, as `state`.
  : > "$HOME_DIR/state"
  run bash "$SCRIPT" 1 --once --config "$CONFIG"
  [ "$status" -eq 1 ] || fail "expected 1, got $status: $output"
  [[ "$output" == *"slot 1: cannot create $HOME_DIR/state"* ]] || fail "no message: $output"
  [ ! -s "$ORDER" ] || fail "went on: $(order)"
}

@test "a github-app failure clones nothing" {
  export JIT_STATUS=1
  run bash "$SCRIPT" 1 --once --config "$CONFIG"
  [ "$status" -eq 1 ] || fail "expected 1, got $status: $output"
  grep -q '^github-app' "$ORDER" || fail "github-app not called: $(order)"
  ! grep -q 'tart' "$ORDER" || fail "tart called: $(order)"
  [[ "$output" == *"slot 1: could not mint a just-in-time runner configuration"* ]] || fail "no message: $output"
  [[ "$output" == *"::error::minting the App token failed: HTTP 401: Bad credentials"* ]] || fail "github-app.sh's error is not in the log: $output"
  grep -qx 'failed [0-9-]*T[0-9:]*Z minting the App token failed: HTTP 401: Bad credentials' "$RUNNER_STATE_DIR/slot1.last-register" ||
    fail "no failed registration recorded: $(cat "$RUNNER_STATE_DIR/slot1.last-register")"
  ! grep -rq "$JIT" "$RUNNER_STATE_DIR" || fail "the configuration is in a state file"
}

@test "a github-app failure with nothing on stderr is recorded as such, and a later success replaces it" {
  export JIT_STATUS=1 JIT_ERROR=""
  run bash "$SCRIPT" 1 --once --config "$CONFIG"
  [ "$status" -eq 1 ] || fail "expected 1, got $status: $output"
  grep -qx 'failed [0-9-]*T[0-9:]*Z github-app.sh printed no error' "$RUNNER_STATE_DIR/slot1.last-register" ||
    fail "wrong record: $(cat "$RUNNER_STATE_DIR/slot1.last-register")"
  export JIT_STATUS=0
  run bash "$SCRIPT" 1 --once --config "$CONFIG"
  [ "$status" -eq 0 ] || fail "failed: $output"
  grep -q '^ok ' "$RUNNER_STATE_DIR/slot1.last-register" || fail "not replaced: $(cat "$RUNNER_STATE_DIR/slot1.last-register")"
}

@test "a failing clone deletes what it may have left and takes no job" {
  stub_cmd tart - << 'BODY'
case "$1" in
  list) cat "$VMS_JSON" ;;
  clone) echo "tart clone" >> "$ORDER"; exit 1 ;;
  *) echo "tart $1 ${2:-}" >> "$ORDER" ;;
esac
BODY
  run bash "$SCRIPT" 1 --once --config "$CONFIG"
  [ "$status" -eq 1 ] || fail "expected 1, got $status: $output"
  [[ "$output" == *"slot 1: could not clone macos-runner-image"* ]] || fail "no message: $output"
  grep -q '^tart delete slot1-' "$ORDER" || fail "not deleted: $(order)"
  ! grep -q 'tart run\|^ssh' "$ORDER" || fail "went on: $(order)"
}

@test "a failed boot deletes the virtual machine and runs no ssh" {
  export IP_STATUS=1
  run bash "$SCRIPT" 1 --once --config "$CONFIG"
  [ "$status" -eq 1 ] || fail "expected 1, got $status: $output"
  [[ "$output" == *"did not boot"* ]] || fail "no message: $output"
  grep -q '^tart delete slot1-' "$ORDER" || fail "not deleted: $(order)"
  ! grep -q '^ssh$' "$ORDER" || fail "ssh ran: $(order)"
  [ ! -e "$RUNNER_STATE_DIR/slot1" ] || fail "state left"
}

@test "a job whose ssh exits 1 still deletes the virtual machine" {
  export SSH_STATUS=1
  run bash "$SCRIPT" 1 --once --config "$CONFIG"
  [ "$status" -eq 1 ] || fail "expected 1, got $status: $output"
  [[ "$output" == *"the job ended with status 1"* ]] || fail "no message: $output"
  grep -q '^failed [0-9-]*T[0-9:]*Z slot 1: the job ended with status 1$' "$RUNNER_STATE_DIR/slot1.last" || fail "no last result: $(cat "$RUNNER_STATE_DIR/slot1.last")"
  [ "$(tail -n 2 "$ORDER" | awk '{ print $1 " " $2 }' | paste -sd, -)" = "tart stop,tart delete" ] || fail "not cleaned: $(order)"
  [ ! -e "$RUNNER_STATE_DIR/slot1" ] || fail "state left"
}

@test "a TERM while the job runs stops and deletes the virtual machine and clears the state" {
  export SSH_HANG=1
  bash "$SCRIPT" 1 --once --config "$CONFIG" > "$BATS_TEST_TMPDIR/out" 2>&1 &
  pid=$!
  wait_for 20 "the job to start" grep -q '^ssh$' "$ORDER"
  [ -e "$RUNNER_STATE_DIR/slot1" ] || fail "no state while running"
  kill -TERM "$pid"
  wait_for 20 "the delete" grep -q '^tart delete slot1-' "$ORDER"
  status=0
  wait "$pid" || status=$?
  [ "$status" -eq 143 ] || fail "expected 143, got $status: $(cat "$BATS_TEST_TMPDIR/out")"
  [ "$(grep -c '^tart delete' "$ORDER")" -eq 1 ] || fail "cleanup not idempotent: $(order)"
  [ ! -e "$RUNNER_STATE_DIR/slot1" ] || fail "state left"
}

@test "a TERM during the cleanup lets it finish, deletes the machine once and then exits 143" {
  export DELETE_WAITS=1
  bash "$SCRIPT" 1 --once --config "$CONFIG" > "$BATS_TEST_TMPDIR/out" 2>&1 &
  pid=$!
  wait_for 20 "the delete" grep -q '^tart delete slot1-' "$ORDER"
  kill -TERM "$pid"
  touch "$BATS_TEST_TMPDIR/release-delete"
  status=0
  wait "$pid" || status=$?
  [ "$status" -eq 143 ] || fail "expected 143, got $status: $(cat "$BATS_TEST_TMPDIR/out")"
  [ "$(grep -c '^tart delete' "$ORDER")" -eq 1 ] || fail "deleted twice: $(order)"
  [ ! -e "$RUNNER_STATE_DIR/slot1" ] || fail "state left"
}

@test "without --once the slot loops until stopped" {
  bash "$SCRIPT" 2 --config "$CONFIG" > "$BATS_TEST_TMPDIR/out" 2>&1 &
  pid=$!
  wait_for 20 "a second job" two_jobs
  kill -TERM "$pid"
  status=0
  wait "$pid" || status=$?
  [ "$status" -eq 143 ] || fail "expected 143, got $status"
  [ "$(grep -c '^tart clone' "$ORDER")" -eq "$(grep -c '^tart delete' "$ORDER")" ] ||
    fail "a VM leaked: $(order) - script output: $(cat "$BATS_TEST_TMPDIR/out")"
  # Each iteration names its VM afresh, even within one second.
  [ "$(grep '^tart clone' "$ORDER" | sort | uniq -d)" = "" ] || fail "a VM name repeated: $(order)"
}

@test "tart list printing something other than JSON is a failure, never no virtual machines" {
  printf 'not json\n' > "$VMS_JSON"
  run bash "$SCRIPT" 1 --once --config "$CONFIG"
  [ "$status" -eq 1 ] || fail "expected 1, got $status: $output"
  [[ "$output" == *"slot 1: could not list its virtual machines"* ]] || fail "no message: $output"
  ! grep -q 'github-app\|clone' "$ORDER" || fail "went on: $(order)"
}

@test "sshd that answers after a few tries still gets the job" {
  export PROBE_FAILS=2
  run bash "$SCRIPT" 1 --once --config "$CONFIG"
  [ "$status" -eq 0 ] || fail "failed: $output"
  [ "$(grep -c '^ssh-probe$' "$ORDER")" -eq 3 ] || fail "wrong probe count: $(order)"
  grep -q '^ssh$' "$ORDER" || fail "no job: $(order)"
}

@test "sshd that never answers deletes the virtual machine and never sends the configuration" {
  export PROBE_FAILS=1000 RUNNER_SSH_READY_SECONDS=1
  run bash "$SCRIPT" 1 --once --config "$CONFIG"
  [ "$status" -eq 1 ] || fail "expected 1, got $status: $output"
  [[ "$output" == *"did not answer ssh within 1s"* ]] || fail "no message: $output"
  ! grep -q '^ssh$' "$ORDER" || fail "job ssh ran: $(order)"
  [ ! -e "$SSH_STDIN" ] || fail "the configuration was sent"
  grep -q '^tart delete slot1-' "$ORDER" || fail "not deleted: $(order)"
}

@test "an empty IP address is a failed boot" {
  export IP_MODE=empty
  run bash "$SCRIPT" 1 --once --config "$CONFIG"
  [ "$status" -eq 1 ] || fail "expected 1, got $status: $output"
  [[ "$output" == *"did not boot: no IP address"* ]] || fail "no message: $output"
  ! grep -q '^ssh' "$ORDER" || fail "ssh ran: $(order)"
  grep -q '^tart delete slot1-' "$ORDER" || fail "not deleted: $(order)"
}

@test "a failing tart set deletes the clone and takes no job" {
  export SET_STATUS=1
  run bash "$SCRIPT" 1 --once --config "$CONFIG"
  [ "$status" -eq 1 ] || fail "expected 1, got $status: $output"
  [[ "$output" == *"slot 1: could not size slot1-"* ]] || fail "no message: $output"
  ! grep -q 'tart run\|^ssh' "$ORDER" || fail "went on: $(order)"
  grep -q '^tart delete slot1-' "$ORDER" || fail "not deleted: $(order)"
  [ ! -e "$RUNNER_STATE_DIR/slot1" ] || fail "state left"
}

@test "a failing disk-clean.sh is a warning and the gate reads the space again" {
  printf '%s\n' 'echo "disk-clean $*" >> "$ORDER"' 'echo "$CLEAN_FREES" > "$FREE_FILE"' 'exit 1' > "$TART_SCRIPTS_DIR/disk-clean.sh"
  free_gb 40
  export CLEAN_FREES=$((150 * 1048576))
  run bash "$SCRIPT" 1 --once --config "$CONFIG"
  [ "$status" -eq 0 ] || fail "failed: $output"
  [[ "$output" == *"::warning::slot 1: disk-clean.sh failed"* ]] || fail "no warning: $output"
  grep -q '^ssh$' "$ORDER" || fail "no job: $(order)"
}

@test "a stale waiting reason is removed when the slot starts" {
  mkdir -p "$RUNNER_STATE_DIR"
  echo "low disk" > "$RUNNER_STATE_DIR/slot1.waiting"
  export JIT_STATUS=1
  run bash "$SCRIPT" 1 --once --config "$CONFIG"
  [ "$status" -eq 1 ] || fail "expected 1, got $status: $output"
  [[ "$output" == *"could not mint a just-in-time runner configuration"* ]] || fail "the slot did not get as far as the registration: $output"
  [ ! -e "$RUNNER_STATE_DIR/slot1.waiting" ] || fail "stale waiting reason kept"
}

@test "a VM that will not delete is warned about and keeps its state file for the next Recover" {
  export DELETE_STATUS=1
  run bash "$SCRIPT" 1 --once --config "$CONFIG"
  [ "$status" -eq 0 ] || fail "failed: $output"
  [[ "$output" == *"::warning::slot 1: could not delete slot1-"*"the next iteration retries"* ]] || fail "no warning: $output"
  grep -q '^pid=[0-9]* vm=slot1-' "$RUNNER_STATE_DIR/slot1" || fail "state file cleared before the VM was gone"
}

@test "a failing stop kills tart run, then deletes the VM" {
  export STOP_STATUS=1 RUN_MODE=hang
  run bash "$SCRIPT" 1 --once --config "$CONFIG"
  [ "$status" -eq 0 ] || fail "failed: $output"
  gone "$BATS_TEST_TMPDIR/run-pid" || fail "tart run still alive"
  grep -q '^tart delete slot1-' "$ORDER" || fail "not deleted: $(order)"
  [ ! -e "$RUNNER_STATE_DIR/slot1" ] || fail "state left"
}

@test "a tart run that ignores TERM is killed after the stop timeout, then the VM is deleted" {
  export STOP_STATUS=1 RUN_MODE=deaf
  run bash "$SCRIPT" 1 --once --config "$CONFIG"
  [ "$status" -eq 0 ] || fail "failed: $output"
  [[ "$output" == *"tart run did not exit within 1s of the stop; killing it"* ]] || fail "no warning: $output"
  gone "$BATS_TEST_TMPDIR/run-pid" || fail "tart run still alive"
  grep -q '^tart delete slot1-' "$ORDER" || fail "not deleted: $(order)"
}

@test "an INT while the job runs deletes the VM and exits 130" {
  export SSH_HANG=1
  # A background job of a non-interactive shell starts with INT ignored, and
  # bash cannot trap a signal ignored on entry: perl restores the default.
  perl -e '$SIG{INT} = "DEFAULT"; exec @ARGV or die' bash "$SCRIPT" 1 --once --config "$CONFIG" > "$BATS_TEST_TMPDIR/out" 2>&1 &
  pid=$!
  wait_for 20 "the job to start" grep -q '^ssh$' "$ORDER"
  kill -INT "$pid"
  status=0
  wait "$pid" || status=$?
  [ "$status" -eq 130 ] || fail "expected 130, got $status: $(cat "$BATS_TEST_TMPDIR/out")"
  grep -q '^tart delete slot1-' "$ORDER" || fail "not deleted: $(order)"
  [ ! -e "$RUNNER_STATE_DIR/slot1" ] || fail "state left"
}

@test "a TERM while the VM boots ends tart ip, deletes the VM and exits 143" {
  export IP_MODE=hang
  bash "$SCRIPT" 1 --once --config "$CONFIG" > "$BATS_TEST_TMPDIR/out" 2>&1 &
  pid=$!
  wait_for 20 "tart ip" test -s "$BATS_TEST_TMPDIR/ip-pid"
  kill -TERM "$pid"
  status=0
  wait "$pid" || status=$?
  [ "$status" -eq 143 ] || fail "expected 143, got $status: $(cat "$BATS_TEST_TMPDIR/out")"
  gone "$BATS_TEST_TMPDIR/ip-pid" || fail "tart ip still alive"
  grep -q '^tart delete slot1-' "$ORDER" || fail "not deleted: $(order)"
  ! grep -q '^ssh' "$ORDER" || fail "ssh ran: $(order)"
}

@test "a TERM while the clone runs still deletes the clone and exits 143" {
  export CLONE_SECONDS=2
  bash "$SCRIPT" 1 --once --config "$CONFIG" > "$BATS_TEST_TMPDIR/out" 2>&1 &
  pid=$!
  wait_for 20 "the clone" test -s "$BATS_TEST_TMPDIR/clone-pid"
  kill -TERM "$pid"
  status=0
  wait "$pid" || status=$?
  [ "$status" -eq 143 ] || fail "expected 143, got $status: $(cat "$BATS_TEST_TMPDIR/out")"
  grep -q '^tart delete slot1-' "$ORDER" || fail "the clone leaked: $(order)"
  ! grep -q '^tart set\|^tart ip\|^ssh' "$ORDER" || fail "went on after the TERM: $(order)"
  [ ! -e "$RUNNER_STATE_DIR/slot1" ] || fail "state left"
}

@test "gone fails when the pid file is missing or empty" {
  ! gone "$BATS_TEST_TMPDIR/no-such-pid" 2> /dev/null || fail "a missing pid file passed"
  : > "$BATS_TEST_TMPDIR/empty-pid"
  ! gone "$BATS_TEST_TMPDIR/empty-pid" 2> /dev/null || fail "an empty pid file passed"
}

# The runbook rotates the image by editing RUNNER_IMAGE: the slot must read the
# file again, or the next clone uses an image image-prune.sh has deleted.
@test "a RUNNER_IMAGE changed between iterations is the next clone's image" {
  # The first github-app call edits the file, after this iteration read it.
  printf '%s\n' 'echo "github-app $*" >> "$ORDER"' \
    'if ! grep -q "^rotated$" "$ORDER"; then sed -i.bak "s/^RUNNER_IMAGE=.*/RUNNER_IMAGE=macos-runner-image-new/" "$2"; echo rotated >> "$ORDER"; fi' \
    'echo "$JIT"' > "$RUNNER_SHARED_SCRIPTS_DIR/github-app.sh"
  bash "$SCRIPT" 2 --config "$CONFIG" > "$BATS_TEST_TMPDIR/out" 2>&1 &
  pid=$!
  wait_for 20 "a second job" two_jobs
  kill -TERM "$pid"
  wait "$pid" || true
  clones="$(stub_calls tart | grep '^clone ' | awk '{ print $2 }' | head -n 2 | paste -sd, -)"
  [ "$clones" = "macos-runner-image,macos-runner-image-new" ] || fail "the new image was not picked up: $clones - $(cat "$BATS_TEST_TMPDIR/out")"
}

# newsyslog renames slotN.log; a slot that kept its first file open would write
# into the renamed (and then compressed and deleted) one for ever.
@test "each iteration reopens slotN.log under RUNNER_LOG_DIR, so a rotated log is let go of" {
  export RUNNER_LOG_DIR="$BATS_TEST_TMPDIR/logs"
  bash "$SCRIPT" 1 --config "$CONFIG" > "$BATS_TEST_TMPDIR/out" 2>&1 &
  pid=$!
  wait_for 20 "the first job" grep -q '^ssh$' "$ORDER"
  wait_for 20 "the first log" grep -q '::group::Cleanup' "$RUNNER_LOG_DIR/slot1.log"
  mv "$RUNNER_LOG_DIR/slot1.log" "$RUNNER_LOG_DIR/slot1.log.0"
  wait_for 20 "a log written after the rotation" grep -q '::group::Recover' "$RUNNER_LOG_DIR/slot1.log"
  kill -TERM "$pid"
  wait "$pid" || true
  grep -q '::group::Clone' "$RUNNER_LOG_DIR/slot1.log.0" || fail "the first iteration did not write the log: $(cat "$RUNNER_LOG_DIR/slot1.log.0")"
  ! grep -q . "$BATS_TEST_TMPDIR/out" || fail "output went to launchd's file, not the log: $(cat "$BATS_TEST_TMPDIR/out")"
}

@test "the Gate waits, taking no job, while disk-clean.sh empties the shared cache" {
  mkdir -p "$RUNNER_STATE_DIR"
  touch "$RUNNER_STATE_DIR/cache-cleaning"
  export RUNNER_CACHE_WAIT_SECONDS=1
  bash "$SCRIPT" 1 --once --config "$CONFIG" > "$BATS_TEST_TMPDIR/out" 2>&1 &
  pid=$!
  wait_for 20 "the waiting reason" grep -q '^cache being emptied$' "$RUNNER_STATE_DIR/slot1.waiting"
  ! grep -q 'github-app\|clone' "$ORDER" || fail "took a job while the cache was emptied: $(order)"
  rm "$RUNNER_STATE_DIR/cache-cleaning"
  status=0
  wait "$pid" || status=$?
  [ "$status" -eq 0 ] || fail "expected 0, got $status: $(cat "$BATS_TEST_TMPDIR/out")"
  grep -q '^ssh$' "$ORDER" || fail "no job after the cleaning ended: $(order)"
  [ ! -e "$RUNNER_STATE_DIR/slot1.waiting" ] || fail "waiting reason left"
}

@test "a cache-cleaning marker older than an hour is a killed run's leftover and does not hold the slot" {
  mkdir -p "$RUNNER_STATE_DIR"
  touch -t 202001010000 "$RUNNER_STATE_DIR/cache-cleaning"
  run bash "$SCRIPT" 1 --once --config "$CONFIG"
  [ "$status" -eq 0 ] || fail "failed: $output"
  [[ "$output" != *"being emptied"* ]] || fail "waited on a stale marker: $output"
  grep -q '^ssh$' "$ORDER" || fail "no job: $(order)"
}

@test "a configuration that stops loading ends the slot, so launchd restarts it" {
  echo 'RUNNER_BOGUS=1' >> "$CONFIG"
  run bash "$SCRIPT" 1 --once --config "$CONFIG"
  [ "$status" -eq 1 ] || fail "expected 1, got $status: $output"
  [[ "$output" == *"unknown key RUNNER_BOGUS"* ]] || fail "no message: $output"
  ! grep -q . "$ORDER" || fail "did something: $(order)"
}

@test "a slot other than 1 or 2, no --config, an unknown argument and a bare --config die with the usage" {
  for args in "3 --config $CONFIG" "x --config $CONFIG" "" "1" "1 --bogus" "1 --config"; do
    # shellcheck disable=SC2086  # the words are the arguments
    run bash "$SCRIPT" $args
    [ "$status" -eq 1 ] || fail "'$args': expected 1, got $status"
    contains "$output" "usage: slot.sh 1|2 --config FILE [--once]" || fail "'$args': no usage: $output"
  done
  ! grep -q . "$ORDER" || fail "did something: $(order)"
}

@test "the remote mount stops before run.sh when the shared cache is not writable or not there" {
  run bash "$SCRIPT" 1 --once --config "$CONFIG"
  [ "$status" -eq 0 ] || fail "failed: $output"
  # Run what the virtual machine would, with the cache paths moved here and
  # fakes for sudo, mount_virtiofs and run.sh.
  mkdir -p "$BATS_TEST_TMPDIR/vm/actions-runner" "$BATS_TEST_TMPDIR/opt/runner-cache/pnpm-store"
  stub_cmd sudo
  printf '#!/bin/bash\necho "run.sh $*" >> "%s"\n' "$ORDER" > "$BATS_TEST_TMPDIR/vm/actions-runner/run.sh"
  as_fakes "$BATS_TEST_TMPDIR/vm/actions-runner/run.sh"
  sed "s|/opt/runner-cache|$BATS_TEST_TMPDIR/opt/runner-cache|g" "$SSH_STDIN.mount" > "$BATS_TEST_TMPDIR/mount.sh"
  run env HOME="$BATS_TEST_TMPDIR/vm" bash -c 'bash -s < "$1"' _ "$BATS_TEST_TMPDIR/mount.sh"
  [ "$status" -eq 3 ] || fail "expected 3, got $status: $output"
  contains "$output" "cocoapods is missing in the virtual machine, which holds: pnpm-store" || fail "no listing: $output"
  # The bug: a named share nests the cache one level down, as runner-cache/.
  rm -rf "$BATS_TEST_TMPDIR/opt/runner-cache/pnpm-store"
  mkdir -p "$BATS_TEST_TMPDIR/opt/runner-cache/runner-cache/pnpm-store"
  run env HOME="$BATS_TEST_TMPDIR/vm" bash -c 'bash -s < "$1"' _ "$BATS_TEST_TMPDIR/mount.sh"
  [ "$status" -eq 3 ] || fail "a nested cache passed: $status: $output"
  contains "$output" "pnpm-store is missing in the virtual machine, which holds: runner-cache" || fail "nesting not shown: $output"
  rm -rf "$BATS_TEST_TMPDIR/opt/runner-cache/runner-cache"
  mkdir -p "$BATS_TEST_TMPDIR/opt/runner-cache/pnpm-store" "$BATS_TEST_TMPDIR/opt/runner-cache/cocoapods"
  chmod a-w "$BATS_TEST_TMPDIR/opt/runner-cache/cocoapods"
  run env HOME="$BATS_TEST_TMPDIR/vm" bash -c 'bash -s < "$1"' _ "$BATS_TEST_TMPDIR/mount.sh"
  chmod u+w "$BATS_TEST_TMPDIR/opt/runner-cache/cocoapods"
  [ "$status" -eq 3 ] || fail "expected 3, got $status: $output"
  contains "$output" "cocoapods is not writable in the virtual machine: run chmod -R a+rwX on the host cache directory" || fail "no fix: $output"
  run env HOME="$BATS_TEST_TMPDIR/vm" bash -c 'bash -s < "$1"' _ "$BATS_TEST_TMPDIR/mount.sh"
  [ "$status" -eq 0 ] || fail "a writable cache failed: $output"
  run env HOME="$BATS_TEST_TMPDIR/vm" bash -c 'bash -s < "$1"' _ "$SSH_STDIN"
  [ "$status" -eq 0 ] || fail "the job failed: $output"
  grep -q "^run.sh --jitconfig $JIT$" "$ORDER" || fail "run.sh not given the configuration: $(order)"
}

@test "a mount that fails records its error in slot<i>.last, runs no job, and deletes the machine" {
  export MOUNT_STATUS=3 MOUNT_ERROR="::error::/opt/runner-cache/pnpm-store is missing in the virtual machine, which holds: runner-cache - the host cache directory is not what is mounted there"
  run bash "$SCRIPT" 1 --once --config "$CONFIG"
  [ "$status" -eq 1 ] || fail "expected 1, got $status: $output"
  ! grep -q '^ssh$' "$ORDER" || fail "the job ran: $(order)"
  [ ! -e "$SSH_STDIN" ] || fail "the configuration was sent"
  grep -qx "failed [0-9-]*T[0-9:]*Z slot 1: the shared cache is not usable in slot1-[0-9-]* (status 3): /opt/runner-cache/pnpm-store is missing in the virtual machine, which holds: runner-cache - the host cache directory is not what is mounted there" \
    "$RUNNER_STATE_DIR/slot1.last" || fail "wrong record: $(cat "$RUNNER_STATE_DIR/slot1.last")"
  [ ! -e "$RUNNER_STATE_DIR/slot1.ready" ] || fail "a failed mount recorded as ready"
  grep -q '^tart delete slot1-' "$ORDER" || fail "not deleted: $(order)"
  [ ! -e "$RUNNER_STATE_DIR/slot1" ] || fail "state left"
  export MOUNT_ERROR=""
  run bash "$SCRIPT" 1 --once --config "$CONFIG"
  [ "$status" -eq 1 ] || fail "expected 1, got $status: $output"
  grep -q 'not usable in slot1-[0-9-]* (status 3): the mount printed no error$' "$RUNNER_STATE_DIR/slot1.last" ||
    fail "wrong record: $(cat "$RUNNER_STATE_DIR/slot1.last")"
}

# disk-clean.sh writes its marker and then looks for a busy slot; the slot
# writes its state file and then looks for the marker. Of the two, one sees
# the other, so the cache is never emptied under a slot that went on.
@test "the slot claims its machine before it looks for the cache-cleaning marker, and gives the claim back while it waits" {
  mkdir -p "$RUNNER_STATE_DIR"
  touch "$RUNNER_STATE_DIR/cache-cleaning"
  export RUNNER_CACHE_WAIT_SECONDS=1
  # find is how the slot looks for the marker: record whether it had claimed.
  real_find="$(command -v find)"
  stub_cmd find "[ ! -e \"\$RUNNER_STATE_DIR/slot1\" ] || echo 'claimed at the marker check' >> \"\$ORDER\"; exec $real_find \"\$@\""
  bash "$SCRIPT" 1 --once --config "$CONFIG" > "$BATS_TEST_TMPDIR/out" 2>&1 &
  pid=$!
  wait_for 20 "the waiting reason" grep -q '^cache being emptied$' "$RUNNER_STATE_DIR/slot1.waiting"
  grep -q '^claimed at the marker check$' "$ORDER" || fail "the slot looked for the marker before it claimed: $(order)"
  [ ! -e "$RUNNER_STATE_DIR/slot1" ] || fail "the slot kept its claim while it waited: $(cat "$RUNNER_STATE_DIR/slot1")"
  rm "$RUNNER_STATE_DIR/cache-cleaning"
  wait "$pid" || true
  grep -q "^pid=[0-9]* vm=slot1-" "$BATS_TEST_TMPDIR/state-at-clone" || fail "no claim when the clone ran"
  grep -q '^ssh$' "$ORDER" || fail "no job: $(order)"
}

@test "a claim whose registration fails is given back" {
  export JIT_STATUS=1
  run bash "$SCRIPT" 1 --once --config "$CONFIG"
  [ "$status" -eq 1 ] || fail "expected 1, got $status: $output"
  [ ! -e "$RUNNER_STATE_DIR/slot1" ] || fail "the claim outlived the iteration: $(cat "$RUNNER_STATE_DIR/slot1")"
}

@test "a pause or timeout from the environment that is not a whole number stops the slot naming it" {
  for variable in RUNNER_SLEEP_SECONDS RUNNER_SSH_READY_SECONDS RUNNER_STOP_TIMEOUT_SECONDS RUNNER_CACHE_WAIT_SECONDS; do
    run env "$variable=soon" bash "$SCRIPT" 1 --once --config "$CONFIG"
    [ "$status" -eq 1 ] || fail "$variable: exited $status: $output"
    contains "$output" "$variable must be a non-negative integer (got 'soon')" || fail "$variable: $output"
  done
  ! grep -q . "$ORDER" || fail "did something: $(order)"
}
