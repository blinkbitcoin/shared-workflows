#!/usr/bin/env bats
# scripts/runner/host-setup.sh - turns a Mac into a self-hosted GitHub Actions
# runner. Run against fakes of uname, df, defaults, launchctl, pmset, sudo,
# softwareupdate, curl, shasum, tar, zsh, hostname, xcrun and pnpm, of the
# setup scripts it calls (HOST_SETUP_SCRIPTS) and of the runner's own
# config.sh, svc.sh and bin/Runner.Listener, which the fake tar unpacks into
# RUNNER_DIR. HOME and RUNNER_DIR are under $BATS_TEST_TMPDIR; the fakes keep
# the machine's state (power, update settings, the service) in $STATE, so a
# second run sees what the first one changed.
#
# Covers every die: an unknown argument; no RUNNER_URL; a malformed
# RUNNER_MIN_FREE_GB or cache cap; not Apple Silicon; no reading from df; too little disk at
# first setup (and not once configured); automatic login not set (never changed,
# even with --yes); no GUI session; a change refused without --yes;
# toolchain.sh or ios.sh failing; a failed download, a checksum mismatch
# and a failed unpack; a configured runner at an older or unknown version
# (refused, never upgraded; a newer one is a runner that updated itself);
# no registration token; config.sh failing; a login zsh failing or printing
# nothing; svc.sh install, start or restart failing; and mktemp failing. And:
# the first run end to end; the second run, which only prints ok; the token in
# no written file; an existing .env keeping its other lines; the cache caps
# written to .env; a runner group;
# RUNNER_NAME from hostname; a running service restarted for new settings; and
# the installed hook wrappers running the cleanup from RUNNER_DIR; and a run
# from the shipped payload (runner/, lib/, setup/) with no .mise.toml.
#
# Every assertion ends in `|| fail "..."` - see test_helper.bash.
load test_helper

setup() {
  SCRIPT="$REPO_ROOT/scripts/runner/host-setup.sh"
  BASE="$(cd "$BATS_TEST_TMPDIR" && pwd -P)"
  export HOME="$BASE/home" STATE="$BASE/state" CALLS="$BASE/calls"
  export HOST_SETUP_SCRIPTS="$BASE/setup-scripts" TEMPLATE="$BASE/runner-template"
  mkdir -p "$HOME" "$STATE" "$HOST_SETUP_SCRIPTS"
  : >"$CALLS"
  unset RUNNER_DIR RUNNER_NAME RUNNER_LABELS RUNNER_GROUP RUNNER_MIN_FREE_GB RUNNER_REGISTRATION_TOKEN \
    RUNNER_PNPM_STORE_CAP_GB RUNNER_COCOAPODS_CAP_GB RUNNER_DERIVED_DATA_CAP_GB \
    SETUP_YES GITHUB_STEP_SUMMARY MISE_DATA_DIR
  # Not exported: the script's own default, $HOME/actions-runner.
  RUNNER_DIR="$HOME/actions-runner"
  export RUNNER_URL=https://github.com/example-organisation RUNNER_NAME=mac-one SETUP_RETRY_DELAY=0
  export FAKE_AUTOLOGIN_USER
  FAKE_AUTOLOGIN_USER="$(id -un)"

  stub_cmd uname 'if [ "$1" = -m ]; then echo "${FAKE_ARCH:-arm64}"; else echo Darwin; fi'
  stub_cmd df '[ -z "${FAKE_DF_FAIL:-}" ] || exit 1
printf "Filesystem 1024-blocks Used Available Capacity Mounted\n/dev/disk3s1 1 1 %s 1%% /\n" "${FAKE_FREE_KB:-209715200}"'
  stub_cmd defaults - <<'EOF'
case "$1 $2" in
  "read /Library/Preferences/com.apple.loginwindow") [ -n "$FAKE_AUTOLOGIN_USER" ] && echo "$FAKE_AUTOLOGIN_USER" ;;
  "read /Library/Preferences/com.apple.SoftwareUpdate") cat "$STATE/update-$3" 2>/dev/null ;;
  "write /Library/Preferences/com.apple.SoftwareUpdate") echo 0 >"$STATE/update-$3" ;;
  *) exit 1 ;;
esac
EOF
  stub_cmd launchctl '[ -z "${FAKE_NO_GUI:-}" ]'
  stub_cmd pmset - <<'EOF'
if [ "$1" = -g ]; then
  if [ -f "$STATE/awake" ]; then printf ' sleep 0\n disksleep 0\n displaysleep 0\n'; else printf ' sleep 1\n disksleep 10\n displaysleep 10\n'; fi
else
  touch "$STATE/awake"
fi
EOF
  stub_cmd sudo 'exec "$@"'
  stub_cmd softwareupdate
  stub_cmd hostname 'echo mac-from-hostname'
  # curl -o FILE URL: a stand-in archive at FILE, or a failure.
  stub_cmd curl - <<'EOF'
[ -z "${FAKE_CURL_FAIL:-}" ] || exit 22
while [ $# -gt 0 ]; do case "$1" in -o) out="$2"; shift 2 ;; *) shift ;; esac; done
echo archive >"$out"
EOF
  stub_cmd shasum 'echo "${FAKE_SHA:-$ACTIONS_RUNNER_SHA256}  $3"'
  # tar -xzf ARCHIVE -C DIRECTORY: the runner template into DIRECTORY.
  stub_cmd tar - <<'EOF'
[ -z "${FAKE_TAR_FAIL:-}" ] || exit 1
[ "$3" = -C ] && [ -d "$4" ] || exit 2
cp -R "$TEMPLATE/." "$4/"
EOF
  stub_cmd zsh 'if [ -n "${FAKE_ZSH_FAIL:-}" ]; then exit 1; fi; printf %s "${FAKE_LOGIN_PATH-/opt/homebrew/bin:/usr/bin:/bin}"'
  # For the hook a wrapper test runs.
  stub_cmd xcrun
  stub_cmd pnpm 'echo "$HOME/Library/pnpm/store/v10"'

  local name
  for name in toolchain ios; do
    printf 'printf "%%s %%s in %%s\\n" %s.sh "$*" "$PWD" >>"$CALLS"\nexit "${FAKE_%s_STATUS:-0}"\n' \
      "$name" "$(printf '%s' "$name" | tr '[:lower:]' '[:upper:]')" >"$HOST_SETUP_SCRIPTS/$name.sh"
  done

  mkdir -p "$TEMPLATE/bin"
  cat >"$TEMPLATE/config.sh" <<'EOF'
#!/bin/bash
printf 'config.sh %s\n' "$*" >>"$CALLS"
[ -z "${FAKE_CONFIG_FAIL:-}" ] || exit 1
printf '{"agentName":"mac-one"}\n' >.runner
EOF
  cat >"$TEMPLATE/svc.sh" <<'EOF'
#!/bin/bash
printf 'svc.sh %s\n' "$*" >>"$CALLS"
case "$1" in
  status)
    if [ ! -f "$STATE/svc-installed" ]; then echo "not installed"
    elif [ -f "$STATE/svc-started" ]; then printf 'Started:\n123 0 actions.runner\n'
    else echo Stopped; fi ;;
  install) [ -z "${FAKE_SVC_INSTALL_FAIL:-}" ] || exit 1; touch "$STATE/svc-installed" ;;
  start) [ -z "${FAKE_SVC_START_FAIL:-}" ] || exit 1; touch "$STATE/svc-started" ;;
  stop) [ -z "${FAKE_SVC_STOP_FAIL:-}" ] || exit 1; /bin/rm -f "$STATE/svc-started" ;;
esac
EOF
  cat >"$TEMPLATE/bin/Runner.Listener" <<'EOF'
#!/bin/bash
echo "${FAKE_INSTALLED_VERSION:-$ACTIONS_RUNNER_VERSION}"
EOF
  as_fakes "$TEMPLATE/config.sh" "$TEMPLATE/svc.sh" "$TEMPLATE/bin/Runner.Listener"
  # shellcheck source=scripts/lib/versions.sh
  . "$REPO_ROOT/scripts/lib/versions.sh"
}

host_setup() { run bash "$SCRIPT" "$@" </dev/null; }
calls() { grep "^$1 " "$CALLS" || true; }

# plant_runner: a runner already unpacked and registered in RUNNER_DIR, its
# service installed and running.
plant_runner() {
  mkdir -p "$RUNNER_DIR"
  cp -R "$TEMPLATE/." "$RUNNER_DIR/"
  printf '{}\n' >"$RUNNER_DIR/.runner"
  touch "$STATE/svc-installed" "$STATE/svc-started"
}

# first_run: the whole setup once, with a token, as an operator would run it.
first_run() { RUNNER_REGISTRATION_TOKEN=token-for-the-first-run host_setup --yes; }

@test "an unknown argument is refused" {
  host_setup --boot
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "unknown argument: --boot (known: --yes)" || fail "output: $output"
}

@test "no RUNNER_URL is named with where it comes from" {
  unset RUNNER_URL
  host_setup --yes
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "missing required environment variable: RUNNER_URL (the organisation or repository URL" || fail "output: $output"
}

@test "a malformed RUNNER_MIN_FREE_GB or cache cap is refused" {
  RUNNER_MIN_FREE_GB=plenty host_setup --yes
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "RUNNER_MIN_FREE_GB must be a non-negative integer (got 'plenty')" || fail "output: $output"
  local name
  for name in RUNNER_PNPM_STORE_CAP_GB RUNNER_COCOAPODS_CAP_GB RUNNER_DERIVED_DATA_CAP_GB; do
    env "$name=big" bash "$SCRIPT" --yes </dev/null >"$BASE/out" 2>&1 && fail "$name=big was accepted"
    grep -qF "$name must be a non-negative integer (got 'big')" "$BASE/out" || fail "$name: $(cat "$BASE/out")"
  done
}

@test "the cache caps from the environment reach .env, keeping its other lines" {
  mkdir -p "$RUNNER_DIR"
  printf 'LANG=en_US.UTF-8\nRUNNER_PNPM_STORE_CAP_GB=99\n' >"$RUNNER_DIR/.env"
  RUNNER_PNPM_STORE_CAP_GB=40 RUNNER_COCOAPODS_CAP_GB=5 RUNNER_DERIVED_DATA_CAP_GB=50 first_run
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  grep -qx 'LANG=en_US.UTF-8' "$RUNNER_DIR/.env" || fail ".env: $(cat "$RUNNER_DIR/.env")"
  [ "$(grep '^RUNNER_PNPM_STORE_CAP_GB=' "$RUNNER_DIR/.env")" = RUNNER_PNPM_STORE_CAP_GB=40 ] || fail ".env: $(cat "$RUNNER_DIR/.env")"
  grep -qx 'RUNNER_COCOAPODS_CAP_GB=5' "$RUNNER_DIR/.env" || fail ".env: $(cat "$RUNNER_DIR/.env")"
  grep -qx 'RUNNER_DERIVED_DATA_CAP_GB=50' "$RUNNER_DIR/.env" || fail ".env: $(cat "$RUNNER_DIR/.env")"
}

@test "an Intel Mac is refused" {
  FAKE_ARCH=x86_64 host_setup --yes
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "this Mac is x86_64; the runner needs Apple Silicon (arm64)" || fail "output: $output"
}

@test "no reading from df is refused" {
  FAKE_DF_FAIL=1 host_setup --yes
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "could not read the free disk space on / from df" || fail "output: $output"
}

@test "a first setup needs 150 GB free; a configured runner does not" {
  FAKE_FREE_KB=$((100 * 1048576)) host_setup --yes
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "only 100 GB free on /; a new runner needs at least 150 GB" || fail "output: $output"
  plant_runner
  FAKE_FREE_KB=$((100 * 1048576)) host_setup --yes
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "ok    arm64, 100 GB free on /" || fail "output: $output"
}

@test "automatic login not set is explained and refused, and never changed, even with --yes" {
  FAKE_AUTOLOGIN_USER="" host_setup --yes
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "System Settings > Users and Groups > Automatically log in as: $(id -un)" || fail "output: $output"
  contains "$output" "automatic login is not set to $(id -un)" || fail "output: $output"
  FAKE_AUTOLOGIN_USER=someone-else host_setup --yes
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "(it is someone-else)" || fail "output: $output"
  [ -z "$(stub_calls defaults | grep -v '^read' || true)" ] || fail "defaults changed something: $(stub_calls defaults)"
  [ -z "$(stub_calls sudo)" ] || fail "sudo ran: $(stub_calls sudo)"
}

@test "no GUI session is refused" {
  FAKE_NO_GUI=1 host_setup --yes
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "$(id -un) has no GUI session" || fail "output: $output"
}

@test "without --yes and no terminal to ask on, a change is refused" {
  host_setup
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "not confirmed: Turn off sleep, disk sleep and display sleep (sudo pmset)" || fail "output: $output"
  [ -z "$(stub_calls sudo)" ] || fail "sudo ran: $(stub_calls sudo)"
}

@test "the first run sets the Mac up and registers the runner" {
  first_run
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(stub_calls pmset | grep -- -a)" = "-a sleep 0 disksleep 0 displaysleep 0" ] || fail "pmset: $(stub_calls pmset)"
  [ "$(stub_calls softwareupdate)" = "--schedule off" ] || fail "softwareupdate: $(stub_calls softwareupdate)"
  [ "$(stub_calls defaults | grep -c '^write /Library/Preferences/com.apple.SoftwareUpdate .* -bool false$')" = 3 ] ||
    fail "defaults: $(stub_calls defaults)"
  local toolchain="$RUNNER_DIR/toolchain"
  [ "$(calls toolchain.sh)" = "toolchain.sh --yes in $toolchain" ] || fail "toolchain.sh: $(calls toolchain.sh)"
  [ "$(calls ios.sh)" = "ios.sh --yes in $toolchain" ] || fail "ios.sh: $(calls ios.sh)"
  [ "$(grep -E '^(node|pnpm|ruby) = ' "$toolchain/.mise.toml")" = "$(grep -E '^(node|pnpm|ruby) = ' "$REPO_ROOT/.mise.toml")" ] ||
    fail "toolchain pins: $(cat "$toolchain/.mise.toml")"
  grep -q '^install:' "$toolchain/Makefile" || fail "Makefile: $(cat "$toolchain/Makefile")"
  [ "$(stub_calls curl)" = "-fsSL -o $(dirname "$(stub_calls tar | awk '{print $2}')")/actions-runner-osx-arm64-$ACTIONS_RUNNER_VERSION.tar.gz https://github.com/actions/runner/releases/download/v$ACTIONS_RUNNER_VERSION/actions-runner-osx-arm64-$ACTIONS_RUNNER_VERSION.tar.gz" ] ||
    fail "curl: $(stub_calls curl)"
  cmp -s "$RUNNER_DIR/hooks/runner/job-cleanup.sh" "$REPO_ROOT/scripts/runner/job-cleanup.sh" || fail "the hook was not copied"
  cmp -s "$RUNNER_DIR/hooks/lib/common.sh" "$REPO_ROOT/scripts/lib/common.sh" || fail "common.sh was not copied"
  grep -qx "ACTIONS_RUNNER_HOOK_JOB_STARTED=$RUNNER_DIR/hooks/job-started.sh" "$RUNNER_DIR/.env" || fail ".env: $(cat "$RUNNER_DIR/.env")"
  grep -qx "ACTIONS_RUNNER_HOOK_JOB_COMPLETED=$RUNNER_DIR/hooks/job-completed.sh" "$RUNNER_DIR/.env" || fail ".env: $(cat "$RUNNER_DIR/.env")"
  grep -qx "RUNNER_MIN_FREE_GB=60" "$RUNNER_DIR/.env" || fail ".env: $(cat "$RUNNER_DIR/.env")"
  grep -qx "RUNNER_PNPM_STORE_CAP_GB=20" "$RUNNER_DIR/.env" || fail ".env: $(cat "$RUNNER_DIR/.env")"
  grep -qx "RUNNER_COCOAPODS_CAP_GB=10" "$RUNNER_DIR/.env" || fail ".env: $(cat "$RUNNER_DIR/.env")"
  grep -qx "RUNNER_DERIVED_DATA_CAP_GB=30" "$RUNNER_DIR/.env" || fail ".env: $(cat "$RUNNER_DIR/.env")"
  [ "$(calls config.sh)" = "config.sh --unattended --url https://github.com/example-organisation --token token-for-the-first-run --name mac-one --labels macos-runner --work _work --replace" ] ||
    fail "config.sh: $(calls config.sh)"
  [ "$(calls svc.sh | grep -v status)" = $'svc.sh install\nsvc.sh start' ] || fail "svc.sh: $(calls svc.sh)"
  [ "$(cat "$RUNNER_DIR/.path")" = "$HOME/.local/share/mise/shims:/opt/homebrew/bin:/usr/bin:/bin" ] || fail ".path: $(cat "$RUNNER_DIR/.path")"
  traced "$output" "Install the GitHub Actions runner $ACTIONS_RUNNER_VERSION" || fail "download not timed: $output"
  traced "$output" "Install the toolchain and check Xcode" || fail "toolchain not timed: $output"
  contains "$output" "  name     mac-one" || fail "output: $output"
  contains "$output" "  labels   macos-runner" || fail "output: $output"
  contains "$output" "  service  running" || fail "output: $output"
  contains "$output" "  free     200 GB on /" || fail "output: $output"
}

@test "a second run changes nothing and prints only ok lines" {
  first_run
  [ "$status" -eq 0 ] || fail "first run exited $status: $output"
  : >"$CALLS"
  : >"$(stub_log sudo)"
  : >"$(stub_log curl)"
  host_setup --yes
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  local line
  while IFS= read -r line; do
    case "$line" in
      "  ok    wrote"* | "  ok    set"* | *"turned off" | *"installed the service" | *"started the service" | *restarted*) fail "changed: $line" ;;
      "  ok    "* | "==> "* | "::group::"* | "::endgroup::" | "trace: "* | "" | "The runner is ready." | "  name "* | "  labels "* | "  service "* | "  free "*) ;;
      *) fail "not an ok line: $line" ;;
    esac
  done <<<"$output"
  [ -z "$(stub_calls sudo)$(stub_calls curl)" ] || fail "changed the machine: $(stub_calls sudo) $(stub_calls curl)"
  [ -z "$(calls config.sh)" ] || fail "registered again: $(calls config.sh)"
  [ "$(calls svc.sh | grep -v status || true)" = "" ] || fail "svc.sh: $(calls svc.sh)"
  contains "$output" "ok    the service is running" || fail "output: $output"
}

@test "the token is in no file the setup wrote" {
  first_run
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  local found
  found="$(grep -rlF token-for-the-first-run "$HOME" "$STATE" || true)"
  [ -z "$found" ] || fail "the token was written to: $found"
}

@test "no registration token, on a runner not yet configured, is named with where to get one" {
  host_setup --yes
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "missing required environment variable: RUNNER_REGISTRATION_TOKEN" || fail "output: $output"
  contains "$output" "gh api -X POST orgs/<organisation>/actions/runners/registration-token --jq .token" || fail "output: $output"
  [ -z "$(calls config.sh)" ] || fail "config.sh ran: $(calls config.sh)"
}

@test "a configured runner at another version is never upgraded, and one that updated itself is fine" {
  plant_runner
  FAKE_INSTALLED_VERSION=2.300.0 host_setup --yes
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "the configured runner is 2.300.0, not the pinned $ACTIONS_RUNNER_VERSION" || fail "output: $output"
  contains "$output" "./config.sh remove --token" || fail "output: $output"
  [ -z "$(stub_calls curl)$(stub_calls tar)" ] || fail "downloaded: $(stub_calls curl)"
  FAKE_INSTALLED_VERSION=9.0.0 host_setup --yes
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "ok    runner 9.0.0 in $RUNNER_DIR (updated itself past the pinned $ACTIONS_RUNNER_VERSION)" || fail "output: $output"
  [ -z "$(stub_calls curl)" ] || fail "downloaded: $(stub_calls curl)"
}

@test "a configured runner of unknown version is refused" {
  plant_runner
  /bin/rm -f "$RUNNER_DIR/bin/Runner.Listener"
  host_setup --yes
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "the configured runner is of an unknown version" || fail "output: $output"
}

@test "an existing .env keeps its other lines and loses a stale hook" {
  mkdir -p "$RUNNER_DIR"
  printf 'LANG=en_US.UTF-8\nACTIONS_RUNNER_HOOK_JOB_STARTED=/old/hook.sh\nCUSTOM=kept\n' >"$RUNNER_DIR/.env"
  first_run
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  grep -qx 'LANG=en_US.UTF-8' "$RUNNER_DIR/.env" || fail ".env: $(cat "$RUNNER_DIR/.env")"
  grep -qx 'CUSTOM=kept' "$RUNNER_DIR/.env" || fail ".env: $(cat "$RUNNER_DIR/.env")"
  [ "$(grep -c '^ACTIONS_RUNNER_HOOK_JOB_STARTED=' "$RUNNER_DIR/.env")" = 1 ] || fail ".env: $(cat "$RUNNER_DIR/.env")"
  ! grep -q /old/hook.sh "$RUNNER_DIR/.env" || fail "the stale hook stayed: $(cat "$RUNNER_DIR/.env")"
}

@test "a runner group, labels and the hostname default reach config.sh" {
  unset RUNNER_NAME
  RUNNER_GROUP=private-repositories RUNNER_LABELS=macos-runner,xcode-26 first_run
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$(calls config.sh)" "--name mac-from-hostname --labels macos-runner,xcode-26 --runnergroup private-repositories --work _work" ||
    fail "config.sh: $(calls config.sh)"
}

@test "a running service is restarted when its settings change" {
  plant_runner
  RUNNER_MIN_FREE_GB=80 host_setup --yes
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(calls svc.sh | grep -v status)" = $'svc.sh stop\nsvc.sh start' ] || fail "svc.sh: $(calls svc.sh)"
  contains "$output" "ok    restarted the service to read the new settings" || fail "output: $output"
  grep -qx "RUNNER_MIN_FREE_GB=80" "$RUNNER_DIR/.env" || fail ".env: $(cat "$RUNNER_DIR/.env")"
}

@test "the installed hook wrappers run the cleanup with RUNNER_DIR found from their place" {
  first_run
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  local workspace="$RUNNER_DIR/_work/app/app"
  mkdir -p "$workspace"
  printf 'x\n' >"$workspace/file"
  unset RUNNER_DIR
  GITHUB_WORKSPACE="$workspace" run bash "$HOME/actions-runner/hooks/job-completed.sh" </dev/null
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ ! -e "$workspace/file" ] || fail "the workspace was not cleaned: $output"
  run bash "$HOME/actions-runner/hooks/job-started.sh" </dev/null
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  traced "$output" "Clean the runner (job started)" || fail "output: $output"
}

@test "toolchain.sh or ios.sh failing stops the setup" {
  FAKE_TOOLCHAIN_STATUS=1 first_run
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "toolchain.sh failed; fix what it named and re-run" || fail "output: $output"
  FAKE_IOS_STATUS=1 first_run
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "ios.sh failed; fix what it named and re-run" || fail "output: $output"
}

@test "a failed download, a checksum mismatch or a failed unpack installs nothing" {
  FAKE_CURL_FAIL=1 first_run
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "could not download https://github.com/actions/runner/releases/download/" || fail "output: $output"
  FAKE_SHA=0000 first_run
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "refusing an unverified runner download" || fail "output: $output"
  [ -z "$(stub_calls tar)" ] || fail "unpacked: $(stub_calls tar)"
  FAKE_TAR_FAIL=1 first_run
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "could not unpack actions-runner-osx-arm64-$ACTIONS_RUNNER_VERSION.tar.gz into $RUNNER_DIR" || fail "output: $output"
  [ -z "$(calls config.sh)" ] || fail "config.sh ran: $(calls config.sh)"
}

@test "config.sh failing names the usual cause" {
  FAKE_CONFIG_FAIL=1 first_run
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "config.sh could not register the runner with https://github.com/example-organisation (an expired token" || fail "output: $output"
}

@test "a login zsh failing or printing no PATH is refused" {
  FAKE_ZSH_FAIL=1 first_run
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "a login zsh could not print its PATH" || fail "output: $output"
  FAKE_LOGIN_PATH="" first_run
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "a login zsh printed an empty PATH" || fail "output: $output"
}

@test "a PATH that already has mise's shims is kept as it is" {
  FAKE_LOGIN_PATH="$HOME/.local/share/mise/shims:/usr/bin" first_run
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(cat "$RUNNER_DIR/.path")" = "$HOME/.local/share/mise/shims:/usr/bin" ] || fail ".path: $(cat "$RUNNER_DIR/.path")"
}

@test "svc.sh install, start or restart failing is refused" {
  FAKE_SVC_INSTALL_FAIL=1 first_run
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "svc.sh install failed" || fail "output: $output"
  FAKE_SVC_START_FAIL=1 first_run
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "svc.sh start failed" || fail "output: $output"
  touch "$STATE/svc-started"
  FAKE_SVC_STOP_FAIL=1 RUNNER_MIN_FREE_GB=70 first_run
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "could not restart the service to read the new settings" || fail "output: $output"
}

@test "it runs from the shipped payload alone, its pins from lib/versions.sh with no .mise.toml" {
  local payload="$BASE/payload"
  mkdir -p "$payload"
  cp -R "$REPO_ROOT/scripts/runner" "$REPO_ROOT/scripts/lib" "$REPO_ROOT/scripts/setup" "$payload/"
  RUNNER_REGISTRATION_TOKEN=token-for-the-first-run run bash "$payload/runner/host-setup.sh" --yes </dev/null
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(sed -nE 's/^(node|pnpm|ruby) = //p' "$RUNNER_DIR/toolchain/.mise.toml" | tr '\n' ' ')" = \
    "\"$RUNNER_NODE_VERSION\" \"$RUNNER_PNPM_VERSION\" \"$RUNNER_RUBY_VERSION\" " ] ||
    fail "toolchain pins: $(cat "$RUNNER_DIR/toolchain/.mise.toml")"
}

@test "mktemp failing is refused, for a written file and for the download" {
  stub_cmd mktemp 'exit 1'
  first_run
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "could not create a temporary file for $RUNNER_DIR/toolchain/.mise.toml" || fail "output: $output"
  stub_cmd mktemp 'if [ "${1:-}" = -d ]; then exit 1; fi; exec /usr/bin/mktemp "$@"'
  first_run
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "could not create a temporary directory for the runner download" || fail "output: $output"
}
