#!/usr/bin/env bats
# scripts/runner/remote-setup.sh - sets up, inspects or removes the runner on a
# Mac over ssh, from a laptop checkout. The laptop is a real git repository in
# $BATS_TEST_TMPDIR holding a copy of the script, scripts/lib/common.sh and a
# fake scripts/runner/host-setup.sh that records what it was given. The Mac is
# a directory, MAC_HOME: the fake ssh runs the remote command there with bash,
# HOME set to it, so the bundle really is cloned and fetched by git; the fake
# scp copies into it. gh, launchctl and pnpm are fakes, and so are the runner's
# svc.sh and config.sh for --status and --remove.
#
# Covers every exit path: no HOST, a bad URL, an unknown flag, a flag without
# its value, --status with --remove, --remove without a URL, too many
# arguments, a malformed REMOTE_SETUP_WAIT_SECONDS or REMOTE_CHECKOUT; a dirty
# tree; gh not logged in; scp and ssh failing; the first clone and the update;
# the token minted only when .runner is missing, through the organisation's
# and the repository's API paths, and its mint failing; the token in no file
# and not on stdout; values with spaces and quotes; host-setup failing; the
# GUI domain check failing (a warning, exit 0); the runner online, online
# after a poll, and never online (exit 1); --status, and its ssh failing;
# --remove with stop failing, with config.sh failing, and its mint failing;
# and the local temporary directory removed.
#
# Every assertion ends in `|| fail "..."` - see test_helper.bash.
load test_helper

setup() {
  SCRIPT="$REPO_ROOT/scripts/runner/remote-setup.sh"
  BASE="$(cd "$BATS_TEST_TMPDIR" && pwd -P)"
  export MAC_HOME="$BASE/mac" LAPTOP="$BASE/laptop" SSH_LOG="$BASE/ssh.log"
  export TMPDIR="$BASE/tmp" FAKE_TOKEN="AAAAtoken-$RANDOM-ZZZZ"
  export GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL="$BASE/gitconfig"
  mkdir -p "$MAC_HOME" "$TMPDIR"
  printf '[user]\n\tname = Test\n\temail = test@example.com\n[commit]\n\tgpgsign = false\n[init]\n\tdefaultBranch = main\n' \
    >"$GIT_CONFIG_GLOBAL"
  unset REMOTE_CHECKOUT RUNNER_DIR FAKE_RUNNER_NAME GITHUB_STEP_SUMMARY
  # One look at GitHub unless a test says otherwise, so a broken case fails fast.
  export REMOTE_SETUP_WAIT_SECONDS=0

  stub_cmd gh - <<'EOF'
case "$*" in
  "auth status") [ -z "${FAKE_GH_LOGGED_OUT:-}" ] || { echo "not logged in" >&2; exit 1; } ;;
  *registration-token* | *remove-token*)
    [ -z "${FAKE_MINT_FAIL:-}" ] || { echo "HTTP 403: Resource not accessible" >&2; exit 1; }
    echo "$FAKE_TOKEN" ;;
  *--paginate*)
    polls=$(( $(cat "$BATS_TEST_TMPDIR/polls" 2>/dev/null || echo 0) + 1 ))
    echo "$polls" >"$BATS_TEST_TMPDIR/polls"
    state="${FAKE_RUNNER_STATUS:-online}"
    [ "$polls" -ge "${FAKE_ONLINE_AT_POLL:-1}" ] || state=offline
    [ "$state" = absent ] || printf 'other-mac\tonline\tx\n%s\t%s\tmacos-runner,self-hosted\n' "${FAKE_RUNNER_NAME:-mac-one}" "$state" ;;
  *) exit 1 ;;
esac
EOF
  stub_cmd launchctl '[ -z "${FAKE_NO_GUI:-}" ]'
  stub_cmd pnpm 'echo "$HOME/pnpm-store"'
  stub_cmd scp '[ -z "${FAKE_SCP_FAIL:-}" ] || exit 1
cp "$2" "$MAC_HOME/${3#*:}"'
  # ssh: log the call (the token masked, as it is never to land in a file) and
  # its stdin, then run the command on the "Mac".
  cat >"$BATS_TEST_TMPDIR/stub-bin/ssh" <<'EOF'
#!/bin/bash
call="$*"
printf '%s\n' "${call//$FAKE_TOKEN/<token>}" >>"$SSH_LOG"
[ -z "${FAKE_SSH_FAIL:-}" ] || exit 255
while [ "$#" -gt 0 ]; do case "$1" in -*) shift ;; *) break ;; esac; done
shift
cd "$MAC_HOME" && HOME="$MAC_HOME" exec bash -c "$*"
EOF
  as_fakes "$BATS_TEST_TMPDIR/stub-bin/ssh"

  mkdir -p "$LAPTOP/scripts/runner" "$LAPTOP/scripts/lib"
  cp "$SCRIPT" "$LAPTOP/scripts/runner/remote-setup.sh"
  cp "$REPO_ROOT/scripts/lib/common.sh" "$LAPTOP/scripts/lib/common.sh"
  cat >"$LAPTOP/scripts/runner/host-setup.sh" <<'EOF'
#!/usr/bin/env bash
set -eu
token=unset
if [ -n "${RUNNER_REGISTRATION_TOKEN+x}" ]; then
  token=wrong
  [ "$RUNNER_REGISTRATION_TOKEN" != "$FAKE_TOKEN" ] || token=passed
fi
printf 'args=%s\nurl=%s\nname=%s\nlabels=%s\ngroup=%s\ndir=%s\ntoken=%s\n' "$*" "$RUNNER_URL" \
  "${RUNNER_NAME-<unset>}" "${RUNNER_LABELS-<unset>}" "${RUNNER_GROUP-<unset>}" "${RUNNER_DIR-<unset>}" \
  "$token" >"$HOME/host-setup.record"
[ "${FAKE_HOST_SETUP_STATUS:-0}" = 0 ] || exit "$FAKE_HOST_SETUP_STATUS"
dir="${RUNNER_DIR:-$HOME/actions-runner}"
mkdir -p "$dir"
[ -f "$dir/.runner" ] ||
  printf '\357\273\277{\n  "agentId": 7,\n  "agentName": "%s",\n  "poolId": 1\n}\n' "${RUNNER_NAME:-mac-one}" >"$dir/.runner"
printf '%s/Library/LaunchAgents/actions.runner.example.mac-one.plist\n' "$HOME" >"$dir/.service"
EOF
  git -C "$LAPTOP" init -q
  git -C "$LAPTOP" add -A
  git -C "$LAPTOP" commit -q -m "first commit"
}

laptop_setup() { run bash "$LAPTOP/scripts/runner/remote-setup.sh" "$@" </dev/null; }
record() { sed -n "s/^$1=//p" "$MAC_HOME/host-setup.record"; }
mac_runner() {
  mkdir -p "$MAC_HOME/actions-runner"
  printf '{"agentName":"mac-one"}\n' >"$MAC_HOME/actions-runner/.runner"
  printf '%s/Library/LaunchAgents/actions.runner.example.mac-one.plist\n' "$MAC_HOME" >"$MAC_HOME/actions-runner/.service"
}
# runner_scripts: the runner's svc.sh and config.sh on the Mac, recording calls.
runner_scripts() {
  mac_runner
  cat >"$MAC_HOME/actions-runner/svc.sh" <<'EOF'
#!/bin/bash
printf 'svc.sh %s\n' "$*" >>"$MAC_HOME/runner-calls"
case "$1" in
  status) echo "Started:"; echo "123 0 actions.runner.example.mac-one" ;;
  *) [ -z "${FAKE_SVC_FAIL:-}" ] || { echo "not installed" >&2; exit 1; } ;;
esac
EOF
  cat >"$MAC_HOME/actions-runner/config.sh" <<'EOF'
#!/bin/bash
token=wrong
[ "$3" != "$FAKE_TOKEN" ] || token=passed
printf 'config.sh %s %s token=%s\n' "$1" "$2" "$token" >>"$MAC_HOME/runner-calls"
[ -z "${FAKE_CONFIG_FAIL:-}" ] || exit 4
EOF
  as_fakes "$MAC_HOME/actions-runner/svc.sh" "$MAC_HOME/actions-runner/config.sh"
}

@test "no HOST is a usage error" {
  run bash "$SCRIPT"
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "no HOST given" || fail "output: $output"
  contains "$output" "remote-setup.sh HOST --status" || fail "no usage: $output"
}

@test "a bad URL is refused, naming the accepted forms" {
  local bad
  for bad in http://github.com/owner https://gitlab.com/owner https://github.com/owner/repository/extra "https://github.com/a b"; do
    run bash "$SCRIPT" mac "$bad"
    [ "$status" -eq 1 ] || fail "$bad: exited $status: $output"
    contains "$output" "https://github.com/<owner> (an organisation) or https://github.com/<owner>/<repository>" ||
      fail "$bad: output: $output"
  done
}

@test "an unknown flag, a flag without a value, two modes and too many arguments are refused" {
  run bash "$SCRIPT" mac https://github.com/example-owner --boot
  [ "$status" -eq 1 ] && contains "$output" "unknown argument: --boot" || fail "unknown flag: $status $output"
  run bash "$SCRIPT" mac https://github.com/example-owner --labels
  [ "$status" -eq 1 ] && contains "$output" "--labels needs a value" || fail "no value: $status $output"
  run bash "$SCRIPT" mac https://github.com/example-owner --status --remove
  [ "$status" -eq 1 ] && contains "$output" "do not go together" || fail "two modes: $status $output"
  run bash "$SCRIPT" mac https://github.com/example-owner extra
  [ "$status" -eq 1 ] && contains "$output" "too many arguments: mac https://github.com/example-owner extra" ||
    fail "too many: $status $output"
}

@test "--remove and setup without a URL are refused" {
  run bash "$SCRIPT" mac --remove
  [ "$status" -eq 1 ] && contains "$output" "no URL given" || fail "remove: $status $output"
  run bash "$SCRIPT" mac
  [ "$status" -eq 1 ] && contains "$output" "no URL given" || fail "setup: $status $output"
}

@test "a malformed REMOTE_SETUP_WAIT_SECONDS or an absolute REMOTE_CHECKOUT is refused" {
  REMOTE_SETUP_WAIT_SECONDS=soon run bash "$SCRIPT" mac https://github.com/example-owner
  [ "$status" -eq 1 ] && contains "$output" "REMOTE_SETUP_WAIT_SECONDS" || fail "wait: $status $output"
  REMOTE_CHECKOUT=/opt/checkout run bash "$SCRIPT" mac https://github.com/example-owner
  [ "$status" -eq 1 ] && contains "$output" "REMOTE_CHECKOUT must be a path relative" || fail "checkout: $status $output"
}

@test "a dirty tree is refused before anything is shipped" {
  echo change >"$LAPTOP/untracked"
  laptop_setup mac https://github.com/example-owner
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "commit or stash them first" || fail "output: $output"
  [ ! -s "$SSH_LOG" ] || fail "ssh ran: $(cat "$SSH_LOG")"
}

@test "gh not logged in is refused with the fix" {
  FAKE_GH_LOGGED_OUT=1 laptop_setup mac https://github.com/example-owner
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "run gh auth login" || fail "output: $output"
  [ ! -s "$SSH_LOG" ] || fail "ssh ran: $(cat "$SSH_LOG")"
}

@test "the first run clones, mints a token, runs host-setup and finds the runner online" {
  laptop_setup mac https://github.com/example-owner/
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(git -C "$MAC_HOME/shared-workflows" rev-parse HEAD)" = "$(git -C "$LAPTOP" rev-parse HEAD)" ] ||
    fail "the Mac's checkout is not the laptop's HEAD"
  [ ! -e "$MAC_HOME/shared-workflows.bundle" ] || fail "the bundle was left on the Mac"
  contains "$output" "Shipped $(git -C "$LAPTOP" log -1 --format='%h first commit')" || fail "no commit line: $output"
  stub_calls gh | grep -qx 'api -X POST orgs/example-owner/actions/runners/registration-token --jq .token' ||
    fail "gh calls: $(stub_calls gh)"
  stub_calls gh | grep -q '^api --paginate orgs/example-owner/actions/runners ' || fail "gh calls: $(stub_calls gh)"
  [ "$(record url)" = https://github.com/example-owner ] || fail "url: $(record url)"
  [ "$(record token)" = passed ] || fail "token: $(record token)"
  [ "$(record name)" = "<unset>" ] && [ "$(record dir)" = "<unset>" ] && [ "$(record args)" = "" ] ||
    fail "record: $(cat "$MAC_HOME/host-setup.record")"
  grep -q '^-t mac cd "$HOME"/shared-workflows && env RUNNER_URL=' "$SSH_LOG" || fail "ssh calls: $(cat "$SSH_LOG")"
  stub_calls launchctl | grep -qx "print gui/$(id -u)/actions.runner.example.mac-one" || fail "launchctl: $(stub_calls launchctl)"
  contains "$output" "runner   mac-one" && contains "$output" "status   online" &&
    contains "$output" "labels   macos-runner,self-hosted" || fail "summary: $output"
  not_contains "$output" "not running in the logged-in screen session" || fail "warned: $output"
  local group
  for group in "Ship the checkout" "Set up the runner on mac" "Verify the runner"; do
    traced "$output" "$group" || fail "no timed group $group: $output"
  done
}

@test "a re-run fetches the new commit into the existing checkout and mints no token" {
  laptop_setup mac https://github.com/example-owner --yes
  [ "$status" -eq 0 ] || fail "first run exited $status: $output"
  git -C "$MAC_HOME/shared-workflows" checkout -q -b some-branch
  git -C "$LAPTOP" commit -q --allow-empty -m "second commit"
  : >"$(stub_log gh)"
  laptop_setup mac https://github.com/example-owner --yes
  [ "$status" -eq 0 ] || fail "second run exited $status: $output"
  [ "$(git -C "$MAC_HOME/shared-workflows" log -1 --format=%s)" = "second commit" ] ||
    fail "the Mac has $(git -C "$MAC_HOME/shared-workflows" log -1 --oneline)"
  [ ! -e "$MAC_HOME/shared-workflows.bundle" ] || fail "the bundle was left on the Mac"
  not_contains "$(stub_calls gh)" registration-token || fail "minted a token: $(stub_calls gh)"
  [ "$(record token)" = unset ] || fail "token: $(record token)"
  [ "$(record args)" = --yes ] || fail "args: $(record args)"
}

@test "a repository URL uses the repository's API paths" {
  laptop_setup mac https://github.com/example-owner/example-repository
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  stub_calls gh | grep -q '^api -X POST repos/example-owner/example-repository/actions/runners/registration-token ' ||
    fail "gh calls: $(stub_calls gh)"
  stub_calls gh | grep -q '^api --paginate repos/example-owner/example-repository/actions/runners ' ||
    fail "gh calls: $(stub_calls gh)"
  [ "$(record url)" = https://github.com/example-owner/example-repository ] || fail "url: $(record url)"
}

@test "a failed token mint names the permission it needs" {
  FAKE_MINT_FAIL=1 laptop_setup mac https://github.com/example-owner
  [ "$status" -eq 1 ] && contains "$output" "it needs an owner of the organisation example-owner" ||
    fail "organisation: $status $output"
  FAKE_MINT_FAIL=1 laptop_setup mac https://github.com/example-owner/example-repository
  [ "$status" -eq 1 ] && contains "$output" "it needs admin rights on the repository example-owner/example-repository" ||
    fail "repository: $status $output"
  [ ! -e "$MAC_HOME/host-setup.record" ] || fail "host-setup ran"
}

@test "the token is in no file and not on stdout" {
  laptop_setup mac https://github.com/example-owner
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(record token)" = passed ] || fail "the token did not reach host-setup"
  not_contains "$output" "$FAKE_TOKEN" || fail "the token is in the output"
  local files
  files="$(grep -rl -- "$FAKE_TOKEN" "$BATS_TEST_TMPDIR" 2>/dev/null || true)"
  [ -z "$files" ] || fail "the token is in: $files"
}

@test "values with spaces, quotes and dollar signs reach host-setup as they were" {
  export FAKE_RUNNER_NAME="mac one's"
  RUNNER_DIR="my runner" laptop_setup mac https://github.com/example-owner \
    --name "mac one's" --labels 'macos "big",arm $HOME' --group 'group `x` $(y)'
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(record name)" = "mac one's" ] || fail "name: $(record name)"
  [ "$(record labels)" = 'macos "big",arm $HOME' ] || fail "labels: $(record labels)"
  [ "$(record group)" = 'group `x` $(y)' ] || fail "group: $(record group)"
  [ "$(record dir)" = "$MAC_HOME/my runner" ] || fail "dir: $(record dir)"
  contains "$output" "runner   mac one's" || fail "summary: $output"
  # A second run reads .runner from that directory, so it mints nothing.
  : >"$(stub_log gh)"
  RUNNER_DIR="my runner" laptop_setup mac https://github.com/example-owner
  [ "$status" -eq 0 ] || fail "second run exited $status: $output"
  not_contains "$(stub_calls gh)" registration-token || fail "minted a token: $(stub_calls gh)"
}

@test "an absolute RUNNER_DIR and REMOTE_CHECKOUT are used as given" {
  mkdir -p "$MAC_HOME/work"
  RUNNER_DIR="$MAC_HOME/elsewhere" REMOTE_CHECKOUT=work/checkout laptop_setup mac https://github.com/example-owner
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ -d "$MAC_HOME/work/checkout/.git" ] || fail "no checkout in work/checkout"
  [ "$(record dir)" = "$MAC_HOME/elsewhere" ] || fail "dir: $(record dir)"
}

@test "host-setup failing propagates its exit status" {
  FAKE_HOST_SETUP_STATUS=3 laptop_setup mac https://github.com/example-owner
  [ "$status" -eq 3 ] || fail "exited $status: $output"
  contains "$output" "the setup on mac failed above (exit 3)" || fail "output: $output"
  not_contains "$output" "Verify the runner" || fail "verified anyway: $output"
}

@test "scp or ssh failing while shipping stops the run" {
  FAKE_SCP_FAIL=1 laptop_setup mac https://github.com/example-owner
  [ "$status" -eq 1 ] && contains "$output" "could not copy the bundle to mac" || fail "scp: $status $output"
  FAKE_SSH_FAIL=1 laptop_setup mac https://github.com/example-owner
  [ "$status" -eq 1 ] && contains "$output" "could not check the bundle out" || fail "ssh: $status $output"
}

@test "a service outside the GUI session is a warning with the fix, and exits 0" {
  FAKE_NO_GUI=1 laptop_setup mac https://github.com/example-owner
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "::warning::the runner service (actions.runner.example.mac-one) is not running in the logged-in screen session on mac" ||
    fail "no warning: $output"
  contains "$output" "Reboot the Mac" && contains "$output" "cd ~/actions-runner && ./svc.sh stop && ./svc.sh start" ||
    fail "no fix: $output"
}

@test "a runner that comes online after a poll is found" {
  FAKE_ONLINE_AT_POLL=2 REMOTE_SETUP_WAIT_SECONDS=5 laptop_setup mac https://github.com/example-owner
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(cat "$BATS_TEST_TMPDIR/polls")" = 2 ] || fail "polled $(cat "$BATS_TEST_TMPDIR/polls") times"
  contains "$output" "status   online" || fail "summary: $output"
}

@test "a runner that never comes online exits 1 after the wait, pointing at its logs" {
  FAKE_RUNNER_STATUS=offline REMOTE_SETUP_WAIT_SECONDS=1 laptop_setup mac https://github.com/example-owner
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  [ "$(cat "$BATS_TEST_TMPDIR/polls")" -ge 2 ] || fail "polled $(cat "$BATS_TEST_TMPDIR/polls") times"
  contains "$output" "status   offline" || fail "summary: $output"
  contains "$output" "mac-one is not online on https://github.com/example-owner after 1s" &&
    contains "$output" "~/Library/Logs/actions.runner.example.mac-one/" || fail "no hint: $output"
  FAKE_RUNNER_STATUS=absent REMOTE_SETUP_WAIT_SECONDS=0 laptop_setup mac https://github.com/example-owner
  [ "$status" -eq 1 ] && contains "$output" "status   not found" || fail "absent: $status $output"
}

@test "a runner with no name in .runner after setup is fatal" {
  cat >"$LAPTOP/scripts/runner/host-setup.sh" <<'EOF'
#!/usr/bin/env bash
mkdir -p "$HOME/actions-runner" && echo '{}' >"$HOME/actions-runner/.runner"
EOF
  git -C "$LAPTOP" commit -q -am "host-setup that registers nothing"
  laptop_setup mac https://github.com/example-owner
  [ "$status" -eq 1 ] && contains "$output" "no agentName in actions-runner/.runner on mac" || fail "$status $output"
}

@test "the local temporary directory is removed, on success and on failure" {
  laptop_setup mac https://github.com/example-owner
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ -z "$(ls -A "$TMPDIR")" ] || fail "left behind: $(ls -A "$TMPDIR")"
  FAKE_SCP_FAIL=1 laptop_setup mac https://github.com/example-owner
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  [ -z "$(ls -A "$TMPDIR")" ] || fail "left behind after a failure: $(ls -A "$TMPDIR")"
}

@test "--status prints the commit, service, GUI session, disk, caches and log" {
  runner_scripts
  git clone -q "$LAPTOP" "$MAC_HOME/shared-workflows"
  mkdir -p "$MAC_HOME/Library/Caches/CocoaPods" "$MAC_HOME/actions-runner/_diag"
  echo pods >"$MAC_HOME/Library/Caches/CocoaPods/file"
  printf 'old\n' >"$MAC_HOME/actions-runner/_diag/Runner_20261201-000000-utc.log"
  touch -t 202612010000 "$MAC_HOME/actions-runner/_diag/Runner_20261201-000000-utc.log"
  printf 'line %s\n' 1 2 3 4 5 6 7 >"$MAC_HOME/actions-runner/_diag/Runner_20261209-000000-utc.log"
  run bash "$SCRIPT" mac --status
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "commit:   $(git -C "$LAPTOP" log -1 --oneline)" || fail "commit: $output"
  contains "$output" "Started:" || fail "service: $output"
  contains "$output" "the service runs in the logged-in screen session" || fail "GUI: $output"
  contains "$output" "Filesystem" || fail "disk: $output"
  printf '%s\n' "$output" | grep -Eq '^  pnpm store +0$' || fail "pnpm store: $output"
  printf '%s\n' "$output" | grep -Eq '^  CocoaPods +[0-9.]+[BKM]' || fail "CocoaPods: $output"
  printf '%s\n' "$output" | grep -Eq '^  DerivedData +0$' || fail "DerivedData: $output"
  contains "$output" "Runner_20261209-000000-utc.log" && contains "$output" "  line 7" &&
    contains "$output" "  line 3" && not_contains "$output" "  line 2" || fail "log: $output"
  [ "$(cat "$MAC_HOME/runner-calls")" = "svc.sh status" ] || fail "runner calls: $(cat "$MAC_HOME/runner-calls")"
  not_contains "$(stub_calls gh)" "api" || fail "gh was called: $(stub_calls gh)"
}

@test "--status on a Mac with nothing set up says so, and exits 0" {
  FAKE_NO_GUI=1 run bash "$SCRIPT" mac --status
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "no checkout at $MAC_HOME/shared-workflows" || fail "commit: $output"
  contains "$output" "no runner in $MAC_HOME/actions-runner" || fail "service: $output"
  contains "$output" "not running in the logged-in screen session" || fail "GUI: $output"
  contains "$output" "no Runner_*.log in $MAC_HOME/actions-runner/_diag" || fail "log: $output"
}

@test "--status fails only when ssh does" {
  FAKE_SSH_FAIL=1 run bash "$SCRIPT" mac --status
  [ "$status" -eq 1 ] && contains "$output" "could not read the runner's state on mac over ssh" || fail "$status $output"
}

@test "--remove tolerates stop and uninstall failing, and unregisters with a removal token" {
  runner_scripts
  FAKE_SVC_FAIL=1 run bash "$SCRIPT" mac https://github.com/example-owner --remove
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  stub_calls gh | grep -qx 'api -X POST orgs/example-owner/actions/runners/remove-token --jq .token' ||
    fail "gh calls: $(stub_calls gh)"
  [ "$(cat "$MAC_HOME/runner-calls")" = "$(printf 'svc.sh stop\nsvc.sh uninstall\nconfig.sh remove --token token=passed')" ] ||
    fail "runner calls: $(cat "$MAC_HOME/runner-calls")"
  grep -q '^-t mac ' "$SSH_LOG" || fail "no terminal: $(cat "$SSH_LOG")"
  contains "$output" "The checkout (~/shared-workflows) and the toolchain stay on the Mac." || fail "output: $output"
  not_contains "$output" "$FAKE_TOKEN" || fail "the token is in the output"
}

@test "--remove fails when config.sh remove fails" {
  runner_scripts
  FAKE_CONFIG_FAIL=1 run bash "$SCRIPT" mac https://github.com/example-owner --remove
  [ "$status" -eq 4 ] || fail "exited $status: $output"
  contains "$output" "removing the runner on mac failed above (exit 4)" || fail "output: $output"
}

@test "--remove stops when the removal token cannot be minted or gh is not logged in" {
  runner_scripts
  FAKE_MINT_FAIL=1 run bash "$SCRIPT" mac https://github.com/example-owner/example-repository --remove
  [ "$status" -eq 1 ] && contains "$output" "could not mint a removal token" &&
    contains "$output" "admin rights on the repository example-owner/example-repository" || fail "mint: $status $output"
  FAKE_GH_LOGGED_OUT=1 run bash "$SCRIPT" mac https://github.com/example-owner --remove
  [ "$status" -eq 1 ] && contains "$output" "run gh auth login" || fail "login: $status $output"
  [ ! -e "$MAC_HOME/runner-calls" ] || fail "the runner was touched: $(cat "$MAC_HOME/runner-calls")"
}
