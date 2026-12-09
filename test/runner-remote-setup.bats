#!/usr/bin/env bats
# scripts/runner/remote-setup.sh - sets up, inspects or removes the runners on
# a Mac over ssh, from a laptop. The laptop is a real git repository in
# $BATS_TEST_TMPDIR holding a copy of the script, scripts/lib/common.sh, a
# scripts/setup/ and a fake scripts/runner/host-setup.sh that records what it
# was given and lays out the runner directories the real one would; one case
# lays the same files out as the installed package, with a package.json. The
# Mac is a directory, MAC_HOME: the fake ssh runs the remote command there with
# bash, HOME set to it, so the tarball really is unpacked into a version
# directory and current repointed; the fake scp copies into it. gh, launchctl
# and pnpm are fakes.
#
# Covers every exit path: no HOST, a bad URL, an unknown flag, a flag without
# its value, a bad --mode or --runners, --status with --remove, --remove without
# a URL, too many arguments, a malformed REMOTE_SETUP_WAIT_SECONDS or
# REMOTE_RUNNER_HOME; gh not logged in; no version to name the files by, from a
# package.json or from git; packing, scp, unpacking and ssh failing; the first
# run and an update (a new version directory, current repointed, the oldest
# versions pruned down to two, what is not a version left alone, and a failed
# prune only a warning); the version from a checkout, dirty included, and from
# the package; in host mode the registration token minted only while a runner
# is unregistered, a removal token only when --runners drops below what is
# registered, the count kept from the Mac without --runners, through the
# organisation's and the repository's API paths, and a mint failing; the
# tokens in no file and not on stdout; values with spaces and quotes; another
# mode than the Mac's refused; tart mode with no tokens and no GitHub check,
# its settings passed on, and the Xcode archive copied once, or named on the
# Mac, or failing to copy; host-setup failing; the GUI domain check failing (a
# warning, exit 0); every runner online, online after a poll, and one never
# online (exit 1); a runner with no name; --status through host-setup, on a Mac
# with nothing set up, and its ssh failing; --remove in host mode with a removal
# token, in tart mode without, host-setup failing, and its mint failing; the
# usage under the package's command name; and the local temporary directory
# removed.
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
  unset REMOTE_RUNNER_HOME REMOTE_SETUP_COMMAND RUNNER_HOME FAKE_RUNNER_NAMES GITHUB_STEP_SUMMARY \
    RUNNER_XCODE_XIP RUNNER_IMAGE RUNNER_APP_ID RUNNER_APP_INSTALLATION_ID
  # One look at GitHub unless a test says otherwise, so a broken case fails fast.
  export REMOTE_SETUP_WAIT_SECONDS=0

  # gh: FAKE_RUNNER_NAMES (|-separated, default mac-one-1) are listed with
  # FAKE_RUNNER_STATUS, from poll FAKE_ONLINE_AT_POLL on.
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
    printf 'other-mac\tonline\tx\n'
    [ "$state" = absent ] && exit 0
    IFS='|' read -r -a names <<<"${FAKE_RUNNER_NAMES:-mac-one-1}"
    for name in "${names[@]}"; do printf '%s\t%s\tmacos-runner,self-hosted\n' "$name" "$state"; done ;;
  *) exit 1 ;;
esac
EOF
  stub_cmd launchctl '[ -z "${FAKE_NO_GUI:-}" ]'
  stub_cmd pnpm 'echo "$HOME/pnpm-store"'
  stub_cmd scp '[ -z "${FAKE_SCP_FAIL:-}" ] || exit 1
case "$3" in *"${FAKE_SCP_FAIL_ON:-<none>}"*) exit 1 ;; esac
if [ -n "${FAKE_SCP_CORRUPT:-}" ]; then echo "not a tarball" >"$MAC_HOME/${3#*:}"; else cp "$2" "$MAC_HOME/${3#*:}"; fi'
  # ssh: log the call (the token masked, as it is never to land in a file) and
  # its stdin, then run the command on the "Mac".
  cat >"$BATS_TEST_TMPDIR/stub-bin/ssh" <<'EOF'
#!/bin/bash
call="$*"
printf '%s\n' "${call//$FAKE_TOKEN/<token>}" >>"$SSH_LOG"
[ -z "${FAKE_SSH_FAIL:-}" ] || exit 255
case "$call" in *"${FAKE_SSH_FAIL_ON:-<none>}"*) exit 255 ;; esac
while [ "$#" -gt 0 ]; do case "$1" in -*) shift ;; *) break ;; esac; done
shift
cd "$MAC_HOME" && HOME="$MAC_HOME" exec bash -c "$*"
EOF
  as_fakes "$BATS_TEST_TMPDIR/stub-bin/ssh"

  mkdir -p "$LAPTOP/scripts/runner" "$LAPTOP/scripts/lib" "$LAPTOP/scripts/setup"
  echo 'echo the setup library' >"$LAPTOP/scripts/setup/lib.sh"
  cp "$SCRIPT" "$LAPTOP/scripts/runner/remote-setup.sh"
  cp "$REPO_ROOT/scripts/lib/common.sh" "$LAPTOP/scripts/lib/common.sh"
  # The fake host-setup.sh: records its arguments and inputs (each token as
  # passed, wrong or unset), records the mode as the real one does, and in host
  # mode leaves RUNNER_COUNT registered runner directories and no others.
  cat >"$LAPTOP/scripts/runner/host-setup.sh" <<'EOF'
#!/usr/bin/env bash
set -eu
token() {
  if [ -z "${!1+x}" ]; then echo unset; elif [ "${!1}" = "$FAKE_TOKEN" ]; then echo passed; else echo wrong; fi
}
printf 'args=%s\nurl=%s\nmode=%s\ncount=%s\nname=%s\nlabels=%s\ngroup=%s\nhome=%s\ntoken=%s\nremoval=%s\nxip=%s\nimage=%s\napp=%s\ninstallation=%s\n' \
  "$*" "${RUNNER_URL-<unset>}" "${RUNNER_MODE-<unset>}" "${RUNNER_COUNT-<unset>}" "${RUNNER_NAME-<unset>}" \
  "${RUNNER_LABELS-<unset>}" "${RUNNER_GROUP-<unset>}" "${RUNNER_HOME-<unset>}" "$(token RUNNER_REGISTRATION_TOKEN)" \
  "$(token RUNNER_REMOVAL_TOKEN)" "${RUNNER_XCODE_XIP-<unset>}" "${RUNNER_IMAGE-<unset>}" "${RUNNER_APP_ID-<unset>}" \
  "${RUNNER_APP_INSTALLATION_ID-<unset>}" >"$HOME/host-setup.record"
[ "${FAKE_HOST_SETUP_STATUS:-0}" = 0 ] || exit "$FAKE_HOST_SETUP_STATUS"
home="${RUNNER_HOME:-$HOME/actions-runners}"
case "$*" in
  --status) echo "the status host-setup printed"; exit 0 ;;
  --remove) rm -rf "$home" "$HOME/.macos-runner"; exit 0 ;;
esac
mkdir -p "$HOME/.macos-runner"
echo "$RUNNER_MODE" >"$HOME/.macos-runner/mode"
[ "$RUNNER_MODE" = host ] || exit 0
count="${RUNNER_COUNT:-1}"
for ((i = 1; i <= count; i++)); do
  mkdir -p "$home/$i"
  [ -f "$home/$i/.runner" ] ||
    printf '\357\273\277{\n  "agentId": 7,\n  "agentName": "%s",\n  "poolId": 1\n}\n' "${RUNNER_NAME:-mac-one}-$i" >"$home/$i/.runner"
  printf '%s/Library/LaunchAgents/actions.runner.example.%s.plist\n' "$HOME" "${RUNNER_NAME:-mac-one}-$i" >"$home/$i/.service"
done
for dir in "$home"/*; do
  case "${dir##*/}" in *[!0-9]*) continue ;; esac
  [ "${dir##*/}" -le "$count" ] || rm -rf "$dir"
done
EOF
  git -C "$LAPTOP" init -q
  git -C "$LAPTOP" add -A
  git -C "$LAPTOP" commit -q -m "first commit"
}

laptop_setup() { run bash "$LAPTOP/scripts/runner/remote-setup.sh" "$@" </dev/null; }
# The version a run from the laptop's checkout ships: its short commit, as git
# describe names it with no tag.
laptop_version() { git -C "$LAPTOP" rev-parse --short HEAD; }
# The version directories on the Mac, sorted, each followed by a space.
versions() { find "$MAC_HOME/macos-runner" -mindepth 1 -maxdepth 1 -type d ! -name '.*' -exec basename {} \; | sort | tr '\n' ' '; }
record() { sed -n "s/^$1=//p" "$MAC_HOME/host-setup.record"; }
# mac_runners N [MODE]: N registered runners on the Mac, set up in MODE (host).
mac_runners() {
  local index
  for ((index = 1; index <= $1; index++)); do
    mkdir -p "$MAC_HOME/actions-runners/$index"
    printf '{"agentName":"mac-one-%s"}\n' "$index" >"$MAC_HOME/actions-runners/$index/.runner"
  done
  mkdir -p "$MAC_HOME/.macos-runner"
  echo "${2:-host}" >"$MAC_HOME/.macos-runner/mode"
}
# shipped: runner files on the Mac, as a first setup leaves them.
shipped() {
  mkdir -p "$MAC_HOME/macos-runner/1.2.3"
  cp -R "$LAPTOP/scripts/." "$MAC_HOME/macos-runner/1.2.3/"
  ln -s 1.2.3 "$MAC_HOME/macos-runner/current"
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

@test "an unknown flag, a flag without a value, two actions and too many arguments are refused" {
  run bash "$SCRIPT" mac https://github.com/example-owner --boot
  { [ "$status" -eq 1 ] && contains "$output" "unknown argument: --boot"; } || fail "unknown flag: $status $output"
  run bash "$SCRIPT" mac https://github.com/example-owner --labels
  { [ "$status" -eq 1 ] && contains "$output" "--labels needs a value"; } || fail "no value: $status $output"
  run bash "$SCRIPT" mac https://github.com/example-owner --status --remove
  { [ "$status" -eq 1 ] && contains "$output" "do not go together"; } || fail "two actions: $status $output"
  run bash "$SCRIPT" mac https://github.com/example-owner extra
  { [ "$status" -eq 1 ] && contains "$output" "too many arguments: mac https://github.com/example-owner extra"; } ||
    fail "too many: $status $output"
}

@test "a --mode other than host or tart, and a --runners that is not a count, are refused" {
  run bash "$SCRIPT" mac https://github.com/example-owner --mode cloud
  { [ "$status" -eq 1 ] && contains "$output" "--mode must be host or tart (got 'cloud')"; } || fail "mode: $status $output"
  local bad
  for bad in 0 two 03 -1; do
    run bash "$SCRIPT" mac https://github.com/example-owner --runners "$bad"
    { [ "$status" -eq 1 ] && contains "$output" "--runners must be a whole number, at least 1 (got '$bad')"; } ||
      fail "runners $bad: $status $output"
  done
}

@test "--remove and setup without a URL are refused" {
  run bash "$SCRIPT" mac --remove
  { [ "$status" -eq 1 ] && contains "$output" "no URL given"; } || fail "remove: $status $output"
  run bash "$SCRIPT" mac
  { [ "$status" -eq 1 ] && contains "$output" "no URL given"; } || fail "setup: $status $output"
}

@test "the usage names the command it was run as" {
  REMOTE_SETUP_COMMAND=setup-macos-runner run bash "$SCRIPT"
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  { contains "$output" "setup-macos-runner HOST URL [--mode M] [--runners N]" && contains "$output" "setup-macos-runner HOST --status"; } ||
    fail "usage: $output"
  not_contains "$output" "remote-setup.sh" || fail "usage: $output"
}

@test "a malformed REMOTE_SETUP_WAIT_SECONDS or an absolute REMOTE_RUNNER_HOME is refused" {
  REMOTE_SETUP_WAIT_SECONDS=soon run bash "$SCRIPT" mac https://github.com/example-owner
  { [ "$status" -eq 1 ] && contains "$output" "REMOTE_SETUP_WAIT_SECONDS"; } || fail "wait: $status $output"
  REMOTE_RUNNER_HOME=/opt/runner run bash "$SCRIPT" mac https://github.com/example-owner
  { [ "$status" -eq 1 ] && contains "$output" "REMOTE_RUNNER_HOME must be a path relative to the Mac's home (got '/opt/runner')"; } ||
    fail "absolute: $status $output"
}

@test "a checkout git cannot describe, or a package.json without a version, is refused before anything is shipped" {
  local plain="$BASE/plain"
  mkdir -p "$plain"
  cp -R "$LAPTOP/scripts/." "$plain/"
  GIT_CEILING_DIRECTORIES="$BASE" run bash "$plain/runner/remote-setup.sh" mac https://github.com/example-owner </dev/null
  { [ "$status" -eq 1 ] && contains "$output" "git describe could not name a version for $plain"; } || fail "git: $status $output"
  echo '{ "name": "app-tooling" }' >"$plain/package.json"
  run bash "$plain/runner/remote-setup.sh" mac https://github.com/example-owner </dev/null
  { [ "$status" -eq 1 ] && contains "$output" "no version in $plain/package.json"; } || fail "package: $status $output"
  [ ! -s "$SSH_LOG" ] || fail "ssh ran: $(cat "$SSH_LOG")"
}

@test "gh not logged in is refused with the fix" {
  FAKE_GH_LOGGED_OUT=1 laptop_setup mac https://github.com/example-owner
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "run gh auth login" || fail "output: $output"
  [ ! -s "$SSH_LOG" ] || fail "ssh ran: $(cat "$SSH_LOG")"
}

@test "the first run unpacks the files, mints a token, runs host-setup in host mode and finds the runner online" {
  laptop_setup mac https://github.com/example-owner/
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  local version
  version="$(laptop_version)"
  [ "$(readlink "$MAC_HOME/macos-runner/current")" = "$version" ] || fail "current: $(ls -l "$MAC_HOME/macos-runner")"
  [ "$(versions)" = "$version " ] || fail "versions: $(versions)"
  local file
  for file in runner/remote-setup.sh runner/host-setup.sh lib/common.sh setup/lib.sh; do
    cmp -s "$MAC_HOME/macos-runner/$version/$file" "$LAPTOP/scripts/$file" || fail "$file was not shipped"
  done
  [ -z "$(find "$MAC_HOME/macos-runner/" -name '._*' -o -name '.unpack.*')" ] || fail "left over: $(ls -A "$MAC_HOME/macos-runner")"
  [ ! -e "$MAC_HOME/macos-runner.tar.gz" ] || fail "the tarball was left on the Mac"
  contains "$output" "Shipped $version to mac:~/macos-runner/$version" || fail "no version line: $output"
  contains "$output" "as they are on disk, uncommitted changes included" || fail "no checkout note: $output"
  stub_calls gh | grep -qx 'api -X POST orgs/example-owner/actions/runners/registration-token --jq .token' ||
    fail "gh calls: $(stub_calls gh)"
  not_contains "$(stub_calls gh)" remove-token || fail "minted a removal token: $(stub_calls gh)"
  stub_calls gh | grep -q '^api --paginate orgs/example-owner/actions/runners ' || fail "gh calls: $(stub_calls gh)"
  [ "$(record url)" = https://github.com/example-owner ] || fail "url: $(record url)"
  [ "$(record token)" = passed ] && [ "$(record removal)" = unset ] || fail "tokens: $(cat "$MAC_HOME/host-setup.record")"
  [ "$(record mode)" = host ] && [ "$(record count)" = 1 ] || fail "record: $(cat "$MAC_HOME/host-setup.record")"
  { [ "$(record name)" = "<unset>" ] && [ "$(record home)" = "<unset>" ] && [ "$(record args)" = "" ]; } ||
    fail "record: $(cat "$MAC_HOME/host-setup.record")"
  grep -q '^-t mac cd "$HOME"/macos-runner/current && env RUNNER_URL=.* bash runner/host-setup.sh$' "$SSH_LOG" ||
    fail "ssh calls: $(cat "$SSH_LOG")"
  stub_calls launchctl | grep -qx "print gui/$(id -u)/actions.runner.example.mac-one-1" || fail "launchctl: $(stub_calls launchctl)"
  { contains "$output" "runner   mac-one-1  online  macos-runner,self-hosted" && contains "$output" "mode     host" &&
    contains "$output" "version  $version"; } || fail "summary: $output"
  not_contains "$output" "not running in the logged-in screen session" || fail "warned: $output"
  local group
  for group in "Ship the runner files" "Set up the runners on mac" "Verify the runners"; do
    traced "$output" "$group" || fail "no timed group $group: $output"
  done
}

@test "an update unpacks a new version, repoints current, keeps two versions and mints no token" {
  laptop_setup mac https://github.com/example-owner --yes
  [ "$status" -eq 0 ] || fail "first run exited $status: $output"
  local first second third
  first="$(laptop_version)"
  touch -t 202601010000 "$MAC_HOME/macos-runner/$first"
  git -C "$LAPTOP" commit -q --allow-empty -m "second commit"
  second="$(laptop_version)"
  : >"$(stub_log gh)"
  laptop_setup mac https://github.com/example-owner --yes
  [ "$status" -eq 0 ] || fail "second run exited $status: $output"
  [ "$(readlink "$MAC_HOME/macos-runner/current")" = "$second" ] || fail "current: $(ls -l "$MAC_HOME/macos-runner")"
  [ "$(versions)" = "$(printf '%s\n' "$first" "$second" | sort | tr '\n' ' ')" ] || fail "versions: $(versions)"
  not_contains "$(stub_calls gh)" token || fail "minted a token: $(stub_calls gh)"
  [ "$(record token)" = unset ] || fail "token: $(record token)"
  [ "$(record args)" = --yes ] || fail "args: $(record args)"
  touch -t 202601020000 "$MAC_HOME/macos-runner/$second"
  echo "echo changed" >"$LAPTOP/scripts/setup/lib.sh"
  third="$(laptop_version)-dirty"
  laptop_setup mac https://github.com/example-owner --yes
  [ "$status" -eq 0 ] || fail "third run exited $status: $output"
  [ "$(readlink "$MAC_HOME/macos-runner/current")" = "$third" ] || fail "current: $(ls -l "$MAC_HOME/macos-runner")"
  [ "$(cat "$MAC_HOME/macos-runner/$third/setup/lib.sh")" = "echo changed" ] || fail "the uncommitted change was not shipped"
  [ "$(versions)" = "$(printf '%s\n' "$second" "$third" | sort | tr '\n' ' ')" ] || fail "versions: $(versions)"
  contains "$output" "removed $first" || fail "no pruning line: $output"
}

@test "the prune leaves what is not a version alone: the tart runners and the Xcode archive" {
  mkdir -p "$MAC_HOME/macos-runner/tart" "$MAC_HOME/macos-runner/xcode" "$MAC_HOME/macos-runner/old-1/runner" "$MAC_HOME/macos-runner/old-2/runner"
  touch "$MAC_HOME/macos-runner/old-1/runner/host-setup.sh" "$MAC_HOME/macos-runner/old-2/runner/host-setup.sh"
  touch -t 202001010000 "$MAC_HOME/macos-runner/tart" "$MAC_HOME/macos-runner/xcode" "$MAC_HOME/macos-runner/old-1"
  laptop_setup mac https://github.com/example-owner
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ -d "$MAC_HOME/macos-runner/tart" ] && [ -d "$MAC_HOME/macos-runner/xcode" ] || fail "pruned what is not a version: $(versions)"
  [ ! -e "$MAC_HOME/macos-runner/old-1" ] && [ -d "$MAC_HOME/macos-runner/old-2" ] || fail "versions: $(versions)"
}

@test "from the installed package the version is the package's, and git is not needed" {
  local package="$BASE/package"
  mkdir -p "$package"
  cp -R "$LAPTOP/scripts/." "$package/"
  printf '{\n  "name": "app-tooling",\n  "version": "9.8.7",\n  "type": "module"\n}\n' >"$package/package.json"
  stub_cmd git 'exit 1'
  run bash "$package/runner/remote-setup.sh" mac https://github.com/example-owner </dev/null
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(readlink "$MAC_HOME/macos-runner/current")" = 9.8.7 ] || fail "current: $(ls -l "$MAC_HOME/macos-runner")"
  [ -f "$MAC_HOME/macos-runner/9.8.7/runner/host-setup.sh" ] || fail "nothing unpacked"
  [ ! -e "$MAC_HOME/macos-runner/9.8.7/package.json" ] || fail "package.json was shipped"
  { contains "$output" "Shipped 9.8.7 to mac:~/macos-runner/9.8.7" && contains "$output" "version  9.8.7"; } || fail "output: $output"
  not_contains "$output" "uncommitted changes included" || fail "a checkout note from the package: $output"
  [ -z "$(stub_calls git)" ] || fail "git ran: $(stub_calls git)"
}

@test "a re-run of the same version replaces its files" {
  laptop_setup mac https://github.com/example-owner
  [ "$status" -eq 0 ] || fail "first run exited $status: $output"
  local version
  version="$(laptop_version)"
  echo stale >"$MAC_HOME/macos-runner/$version/stale"
  laptop_setup mac https://github.com/example-owner
  [ "$status" -eq 0 ] || fail "second run exited $status: $output"
  [ ! -e "$MAC_HOME/macos-runner/$version/stale" ] || fail "the old files were kept"
  [ "$(versions)" = "$version " ] || fail "versions: $(versions)"
}

@test "a failed unpack leaves current and the versions as they were, and nothing half-written" {
  laptop_setup mac https://github.com/example-owner
  [ "$status" -eq 0 ] || fail "first run exited $status: $output"
  local version
  version="$(laptop_version)"
  git -C "$LAPTOP" commit -q --allow-empty -m "second commit"
  FAKE_SCP_CORRUPT=1 laptop_setup mac https://github.com/example-owner
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "could not unpack the runner files into ~/macos-runner/$(laptop_version) on mac" || fail "output: $output"
  [ "$(readlink "$MAC_HOME/macos-runner/current")" = "$version" ] || fail "current: $(ls -l "$MAC_HOME/macos-runner")"
  [ "$(versions)" = "$version " ] || fail "versions: $(versions)"
  [ -z "$(find "$MAC_HOME/macos-runner/" -name '.unpack.*')" ] || fail "left over: $(ls -A "$MAC_HOME/macos-runner")"
  [ ! -e "$MAC_HOME/macos-runner.tar.gz" ] || fail "the tarball was left on the Mac"
}

@test "a failed prune is a warning, and the setup still succeeds" {
  FAKE_SSH_FAIL_ON=prune laptop_setup mac https://github.com/example-owner
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "::warning::could not delete the runner files older than the newest 2 versions in ~/macos-runner on mac" ||
    fail "no warning: $output"
  contains "$output" "mac-one-1  online" || fail "summary: $output"
}

@test "reading the runners' state failing stops the setup before host-setup runs" {
  FAKE_SSH_FAIL_ON=facts laptop_setup mac https://github.com/example-owner
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "could not read the runners' state on mac over ssh" || fail "output: $output"
  [ ! -e "$MAC_HOME/host-setup.record" ] || fail "host-setup ran"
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
  { [ "$status" -eq 1 ] && contains "$output" "it needs an owner of the organisation example-owner"; } ||
    fail "organisation: $status $output"
  FAKE_MINT_FAIL=1 laptop_setup mac https://github.com/example-owner/example-repository
  { [ "$status" -eq 1 ] && contains "$output" "it needs admin rights on the repository example-owner/example-repository"; } ||
    fail "repository: $status $output"
  mac_runners 2
  FAKE_MINT_FAIL=1 laptop_setup mac https://github.com/example-owner --runners 1
  { [ "$status" -eq 1 ] && contains "$output" "could not mint a removal token for https://github.com/example-owner, to unregister the runners past 1"; } ||
    fail "removal: $status $output"
  [ ! -e "$MAC_HOME/host-setup.record" ] || fail "host-setup ran"
}

@test "--runners 3 sets up three runners and waits for every one of them" {
  FAKE_RUNNER_NAMES="mac-one-1|mac-one-2|mac-one-3" laptop_setup mac https://github.com/example-owner --runners 3
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(record count)" = 3 ] && [ "$(record token)" = passed ] || fail "record: $(cat "$MAC_HOME/host-setup.record")"
  local index
  for index in 1 2 3; do
    contains "$output" "runner   mac-one-$index  online" || fail "summary: $output"
  done
  FAKE_RUNNER_NAMES="mac-one-1|mac-one-3" laptop_setup mac https://github.com/example-owner --runners 3
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "runner   mac-one-2  not found" || fail "summary: $output"
  contains "$output" "::warning::mac-one-2 not online on https://github.com/example-owner after 0s" || fail "output: $output"
}

@test "without --runners the Mac keeps its count, and fewer than it has mints a removal token alone" {
  mac_runners 3
  FAKE_RUNNER_NAMES="mac-one-1|mac-one-2|mac-one-3" laptop_setup mac https://github.com/example-owner
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(record count)" = 3 ] || fail "count: $(record count)"
  not_contains "$(stub_calls gh)" token || fail "minted a token: $(stub_calls gh)"
  laptop_setup mac https://github.com/example-owner --runners 1
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(record count)" = 1 ] && [ "$(record removal)" = passed ] && [ "$(record token)" = unset ] ||
    fail "record: $(cat "$MAC_HOME/host-setup.record")"
  stub_calls gh | grep -qx 'api -X POST orgs/example-owner/actions/runners/remove-token --jq .token' || fail "gh: $(stub_calls gh)"
  [ ! -e "$MAC_HOME/actions-runners/2" ] || fail "the fake host-setup kept runner 2"
}

@test "the tokens are in no file and not on stdout" {
  mac_runners 2
  rm "$MAC_HOME/actions-runners/1/.runner"
  laptop_setup mac https://github.com/example-owner --runners 1
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(record token)" = passed ] && [ "$(record removal)" = passed ] || fail "the tokens did not reach host-setup"
  not_contains "$output" "$FAKE_TOKEN" || fail "a token is in the output"
  local files
  files="$(grep -rl -- "$FAKE_TOKEN" "$BATS_TEST_TMPDIR" 2>/dev/null || true)"
  [ -z "$files" ] || fail "a token is in: $files"
}

@test "values with spaces, quotes and dollar signs reach host-setup as they were" {
  export FAKE_RUNNER_NAMES="mac one's-1"
  RUNNER_HOME="my runners" laptop_setup mac https://github.com/example-owner \
    --name "mac one's" --labels 'macos "big",arm $HOME' --group 'group `x` $(y)'
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(record name)" = "mac one's" ] || fail "name: $(record name)"
  [ "$(record labels)" = 'macos "big",arm $HOME' ] || fail "labels: $(record labels)"
  [ "$(record group)" = 'group `x` $(y)' ] || fail "group: $(record group)"
  [ "$(record home)" = "$MAC_HOME/my runners" ] || fail "home: $(record home)"
  contains "$output" "runner   mac one's-1  online" || fail "summary: $output"
  # A second run reads .runner from that directory, so it mints nothing.
  : >"$(stub_log gh)"
  RUNNER_HOME="my runners" laptop_setup mac https://github.com/example-owner
  [ "$status" -eq 0 ] || fail "second run exited $status: $output"
  not_contains "$(stub_calls gh)" registration-token || fail "minted a token: $(stub_calls gh)"
}

@test "an absolute RUNNER_HOME and a nested REMOTE_RUNNER_HOME are used as given" {
  mkdir -p "$MAC_HOME/work"
  RUNNER_HOME="$MAC_HOME/elsewhere" REMOTE_RUNNER_HOME=work/runner laptop_setup mac https://github.com/example-owner
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(readlink "$MAC_HOME/work/runner/current")" = "$(laptop_version)" ] || fail "no runner files in work/runner"
  [ "$(record home)" = "$MAC_HOME/elsewhere" ] || fail "home: $(record home)"
  [ -f "$MAC_HOME/elsewhere/1/.runner" ] || fail "no runner in the absolute RUNNER_HOME"
}

@test "another mode than the one the Mac is set up in is refused before host-setup runs" {
  mac_runners 1 tart
  laptop_setup mac https://github.com/example-owner --mode host
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "mac is set up in tart mode; remove it first (remote-setup.sh mac https://github.com/example-owner --remove), then set up host" ||
    fail "output: $output"
  [ ! -e "$MAC_HOME/host-setup.record" ] || fail "host-setup ran"
}

@test "tart mode mints no token, passes its settings on and checks nothing on GitHub" {
  RUNNER_XCODE_XIP=/Users/Shared/Xcode_26.1.xip RUNNER_IMAGE=macos-runner-26.1 RUNNER_APP_ID=12 RUNNER_APP_INSTALLATION_ID=34 \
    laptop_setup mac https://github.com/example-owner --mode tart --runners 2
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(record mode)" = tart ] && [ "$(record count)" = 2 ] || fail "record: $(cat "$MAC_HOME/host-setup.record")"
  [ "$(record token)" = unset ] && [ "$(record removal)" = unset ] || fail "record: $(cat "$MAC_HOME/host-setup.record")"
  [ "$(record xip)" = /Users/Shared/Xcode_26.1.xip ] || fail "xip: $(record xip)"
  [ "$(record image)" = macos-runner-26.1 ] && [ "$(record app)" = 12 ] && [ "$(record installation)" = 34 ] ||
    fail "record: $(cat "$MAC_HOME/host-setup.record")"
  not_contains "$(stub_calls gh)" token || fail "minted a token: $(stub_calls gh)"
  not_contains "$(stub_calls gh)" paginate || fail "looked for runners on GitHub: $(stub_calls gh)"
  { contains "$output" "mode     tart" && contains "$output" "remote-setup.sh mac --status"; } || fail "summary: $output"
  # The Mac now records tart, so a run without --mode stays in it.
  laptop_setup mac https://github.com/example-owner
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(record mode)" = tart ] && [ "$(record count)" = "<unset>" ] && [ "$(record xip)" = "<unset>" ] ||
    fail "record: $(cat "$MAC_HOME/host-setup.record")"
}

@test "tart mode copies an Xcode archive on the laptop to the Mac once, and stops when it cannot" {
  local xip="$BASE/Xcode_26.1.xip"
  printf 'an Xcode archive\n' >"$xip"
  RUNNER_XCODE_XIP="$xip" laptop_setup mac https://github.com/example-owner --mode tart
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  cmp -s "$xip" "$MAC_HOME/macos-runner/xcode/Xcode_26.1.xip" || fail "the archive was not copied"
  [ "$(record xip)" = "$MAC_HOME/macos-runner/xcode/Xcode_26.1.xip" ] || fail "xip: $(record xip)"
  traced "$output" "Copy the Xcode archive to mac" || fail "the copy was not timed: $output"
  : >"$(stub_log scp)"
  RUNNER_XCODE_XIP="$xip" laptop_setup mac https://github.com/example-owner --mode tart
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  not_contains "$(stub_calls scp)" Xcode || fail "copied again: $(stub_calls scp)"
  contains "$output" "not copying it again" || fail "output: $output"
  /bin/rm -rf "$MAC_HOME/macos-runner/xcode"
  FAKE_SCP_FAIL_ON=xcode/ RUNNER_XCODE_XIP="$xip" laptop_setup mac https://github.com/example-owner --mode tart
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "could not copy $xip to mac" || fail "output: $output"
  FAKE_SSH_FAIL_ON=mkdir RUNNER_XCODE_XIP="$xip" laptop_setup mac https://github.com/example-owner --mode tart
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "could not create ~/macos-runner/xcode on mac" || fail "output: $output"
  FAKE_SSH_FAIL_ON=" size " RUNNER_XCODE_XIP="$xip" laptop_setup mac https://github.com/example-owner --mode tart
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "could not ask mac about ~/macos-runner/xcode/Xcode_26.1.xip" || fail "output: $output"
}

@test "host-setup failing propagates its exit status" {
  FAKE_HOST_SETUP_STATUS=3 laptop_setup mac https://github.com/example-owner
  [ "$status" -eq 3 ] || fail "exited $status: $output"
  contains "$output" "the setup on mac failed above (exit 3)" || fail "output: $output"
  not_contains "$output" "Verify the runners" || fail "verified anyway: $output"
}

@test "packing, scp or ssh failing while shipping stops the run" {
  stub_cmd tar 'exit 1'
  laptop_setup mac https://github.com/example-owner
  { [ "$status" -eq 1 ] && contains "$output" "could not pack runner/, lib/ and setup/ of $LAPTOP/scripts"; } || fail "tar: $status $output"
  rm "$BATS_TEST_TMPDIR/stub-bin/tar"
  FAKE_SCP_FAIL=1 laptop_setup mac https://github.com/example-owner
  { [ "$status" -eq 1 ] && contains "$output" "could not copy the runner files to mac"; } || fail "scp: $status $output"
  FAKE_SSH_FAIL=1 laptop_setup mac https://github.com/example-owner
  { [ "$status" -eq 1 ] && contains "$output" "could not unpack the runner files into ~/macos-runner/"; } || fail "ssh: $status $output"
  [ ! -e "$MAC_HOME/host-setup.record" ] || fail "host-setup ran"
}

@test "a service outside the GUI session is a warning with the fix, and exits 0" {
  FAKE_NO_GUI=1 laptop_setup mac https://github.com/example-owner
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "::warning::the service of mac-one-1 (actions.runner.example.mac-one-1) is not running in the logged-in screen session on mac" ||
    fail "no warning: $output"
  { contains "$output" "Reboot the Mac" && contains "$output" "cd ~/actions-runners/1 && ./svc.sh stop && ./svc.sh start"; } ||
    fail "no fix: $output"
}

@test "a runner that comes online after a poll is found" {
  FAKE_ONLINE_AT_POLL=2 REMOTE_SETUP_WAIT_SECONDS=5 laptop_setup mac https://github.com/example-owner
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(cat "$BATS_TEST_TMPDIR/polls")" = 2 ] || fail "polled $(cat "$BATS_TEST_TMPDIR/polls") times"
  contains "$output" "mac-one-1  online" || fail "summary: $output"
}

@test "a runner that never comes online exits 1 after the wait, pointing at the logs" {
  # Three seconds, not one: the first poll alone can cross a one-second
  # deadline on a loaded machine, and then there is no second.
  FAKE_RUNNER_STATUS=offline REMOTE_SETUP_WAIT_SECONDS=3 laptop_setup mac https://github.com/example-owner
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  [ "$(cat "$BATS_TEST_TMPDIR/polls")" -ge 2 ] || fail "polled $(cat "$BATS_TEST_TMPDIR/polls") times"
  contains "$output" "runner   mac-one-1  offline" || fail "summary: $output"
  { contains "$output" "mac-one-1 not online on https://github.com/example-owner after 3s" &&
    contains "$output" "~/Library/Logs/actions.runner.*/ on mac"; } || fail "no hint: $output"
  FAKE_RUNNER_STATUS=absent laptop_setup mac https://github.com/example-owner
  { [ "$status" -eq 1 ] && contains "$output" "runner   mac-one-1  not found"; } || fail "absent: $status $output"
  stub_cmd gh 'case "$*" in "auth status") exit 0 ;; *) exit 1 ;; esac'
  laptop_setup mac https://github.com/example-owner
  { [ "$status" -eq 1 ] && contains "$output" "the runners not online"; } || fail "no listing: $status $output"
}

@test "a runner with no name in .runner after setup is fatal" {
  cat >"$LAPTOP/scripts/runner/host-setup.sh" <<'EOF'
#!/usr/bin/env bash
mkdir -p "$HOME/actions-runners/1" && echo '{}' >"$HOME/actions-runners/1/.runner"
EOF
  git -C "$LAPTOP" commit -q -am "host-setup that registers nothing"
  laptop_setup mac https://github.com/example-owner
  { [ "$status" -eq 1 ] && contains "$output" "no agentName in actions-runners/1/.runner on mac; host-setup.sh did not register runner 1"; } ||
    fail "$status $output"
}

@test "the local temporary directory is removed, on success and on failure" {
  laptop_setup mac https://github.com/example-owner
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ -z "$(ls -A "$TMPDIR")" ] || fail "left behind: $(ls -A "$TMPDIR")"
  FAKE_SCP_FAIL=1 laptop_setup mac https://github.com/example-owner
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  [ -z "$(ls -A "$TMPDIR")" ] || fail "left behind after a failure: $(ls -A "$TMPDIR")"
}

@test "--status prints the active version and what host-setup.sh --status prints" {
  shipped
  RUNNER_HOME="my runners" run bash "$SCRIPT" mac --status
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "version:  1.2.3" || fail "version: $output"
  contains "$output" "the status host-setup printed" || fail "status: $output"
  [ "$(record args)" = --status ] && [ "$(record home)" = "$MAC_HOME/my runners" ] || fail "record: $(cat "$MAC_HOME/host-setup.record")"
  not_contains "$(stub_calls gh)" "api" || fail "gh was called: $(stub_calls gh)"
  run bash "$SCRIPT" mac --status
  [ "$(record home)" = "<unset>" ] || fail "home: $(record home)"
}

@test "--status on a Mac with nothing set up says so, and exits 0" {
  run bash "$SCRIPT" mac --status
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "no runner files at $MAC_HOME/macos-runner/current" || fail "version: $output"
  [ ! -e "$MAC_HOME/host-setup.record" ] || fail "host-setup ran"
}

@test "--status fails only when ssh does" {
  FAKE_SSH_FAIL=1 run bash "$SCRIPT" mac --status
  { [ "$status" -eq 1 ] && contains "$output" "could not read the runners' state on mac over ssh"; } || fail "$status $output"
}

@test "--remove in host mode passes a removal token to host-setup.sh --remove, in a terminal" {
  shipped
  mac_runners 2
  RUNNER_HOME="$MAC_HOME/actions-runners" run bash "$SCRIPT" mac https://github.com/example-owner --remove
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  stub_calls gh | grep -qx 'api -X POST orgs/example-owner/actions/runners/remove-token --jq .token' ||
    fail "gh calls: $(stub_calls gh)"
  [ "$(record args)" = --remove ] && [ "$(record removal)" = passed ] && [ "$(record home)" = "$MAC_HOME/actions-runners" ] ||
    fail "record: $(cat "$MAC_HOME/host-setup.record")"
  grep -q '^-t mac ' "$SSH_LOG" || fail "no terminal: $(cat "$SSH_LOG")"
  contains "$output" "Removed the runners of https://github.com/example-owner from mac." || fail "output: $output"
  contains "$output" "The runner files (~/macos-runner) and the toolchain stay on the Mac." || fail "output: $output"
  not_contains "$output" "$FAKE_TOKEN" || fail "the token is in the output"
}

@test "--remove in tart mode mints no token" {
  shipped
  mac_runners 0 tart
  run bash "$SCRIPT" mac https://github.com/example-owner --remove
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(record removal)" = unset ] || fail "record: $(cat "$MAC_HOME/host-setup.record")"
  not_contains "$(stub_calls gh)" token || fail "minted a token: $(stub_calls gh)"
}

@test "--remove fails with host-setup.sh's status" {
  shipped
  FAKE_HOST_SETUP_STATUS=4 run bash "$SCRIPT" mac https://github.com/example-owner --remove
  [ "$status" -eq 4 ] || fail "exited $status: $output"
  contains "$output" "removing the runners on mac failed above (exit 4)" || fail "output: $output"
}

@test "--remove stops when the removal token cannot be minted or gh is not logged in" {
  shipped
  FAKE_MINT_FAIL=1 run bash "$SCRIPT" mac https://github.com/example-owner/example-repository --remove
  { [ "$status" -eq 1 ] && contains "$output" "could not mint a removal token" &&
    contains "$output" "admin rights on the repository example-owner/example-repository"; } || fail "mint: $status $output"
  FAKE_GH_LOGGED_OUT=1 run bash "$SCRIPT" mac https://github.com/example-owner --remove
  { [ "$status" -eq 1 ] && contains "$output" "run gh auth login"; } || fail "login: $status $output"
  [ ! -e "$MAC_HOME/host-setup.record" ] || fail "host-setup ran"
}
