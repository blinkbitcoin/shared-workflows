#!/usr/bin/env bats
# Every assertion ends in `|| fail "..."` - see test_helper.bash.
#
# `sdkmanager` is stubbed: what is under test is where the script *finds* the
# binary, what it asks it for, and how it retries - not Google's CDN. The stub
# appends its argv to a log and fails its first $WORKFLOWS_TEST_FAILURES invocations,
# so a test can assert both the request and the number of attempts.
#
# On a self-hosted runner, whose SDK every runner on the machine shares, the
# script holds `flock` on the SDK's lock around its installs and purges, and
# installs what android-emulator-runner will ask for under it. `flock` is
# stubbed too: it marks the lock held, and the sdkmanager stub prefixes each
# call it receives while it is held with [locked].
load test_helper

# make_sdk [REL_BIN_DIR] - a fake SDK root with a stub sdkmanager at REL_BIN_DIR
# (empty installs no binary at all). Sets SDK and SDK_LOG.
make_sdk() {
  local bin_dir="${1-cmdline-tools/latest/bin}"
  SDK="$BATS_TEST_TMPDIR/sdk"
  SDK_LOG="$SDK/sdkmanager.log"
  rm -rf "$SDK"
  mkdir -p "$SDK"
  : > "$SDK_LOG"
  if [ -n "$bin_dir" ]; then
    mkdir -p "$SDK/$bin_dir"
    cat > "$SDK/$bin_dir/sdkmanager" <<SH
#!/usr/bin/env bash
printf '%s\n' "\$*" >> "$SDK_LOG"
attempts=\$(grep -c . "$SDK_LOG")
if [ -e "$SDK/.lock-held" ]; then sed -i.bak '\$s/^/[locked] /' "$SDK_LOG"; fi
if [ "\$attempts" -le "\${WORKFLOWS_TEST_FAILURES:-0}" ]; then
  echo "Error on ZipFile unknown archive" >&2
  exit 1
fi
exit 0
SH
    as_fakes "$SDK/$bin_dir/sdkmanager"
  fi
  # The download cache the script purges between attempts, so a test can watch
  # it go.
  mkdir -p "$SDK/.downloadIntermediates"
  export ANDROID_HOME="$SDK"
}

# install ARGS... - run the script against the fake SDK root. HOME points at it
# too, so the `$HOME/.android/cache` purge stays inside the test's tmpdir.
install() {
  run env HOME="$SDK" bash "$REPO_ROOT/scripts/ci/android-sdk-install.sh" "$@"
}

calls() { grep -c . "$SDK_LOG"; }

# ANDROID_HOME is unset rather than trusted: a developer machine with a real
# Android SDK would otherwise satisfy every lookup and these tests would pass
# without ever running the stub.
setup() {
  unset ANDROID_HOME ANDROID_SDK_ROOT ANDROID_SDK_RETRIES WORKFLOWS_TEST_FAILURES RUNNER_ENVIRONMENT \
    WORKFLOWS_FORCE_RUNNER_SCRIPTS WORKFLOWS_ANDROID_API_LEVEL WORKFLOWS_ANDROID_TARGET WORKFLOWS_ANDROID_ARCH
  make_sdk
  # flock FD: the lock held from here on (it is held until the script exits);
  # FAKE_FLOCK_FAIL refuses it.
  stub_cmd flock '[ -z "${FAKE_FLOCK_FAIL:-}" ] || exit 1
touch "$ANDROID_HOME/.lock-held"'
}

# self_hosted ARGS...: the script on a self-hosted runner, with the API level,
# target and arch android-emulator-runner is given.
self_hosted() {
  RUNNER_ENVIRONMENT=self-hosted WORKFLOWS_ANDROID_API_LEVEL="${WORKFLOWS_ANDROID_API_LEVEL-34}" \
    WORKFLOWS_ANDROID_TARGET="${WORKFLOWS_ANDROID_TARGET-default}" WORKFLOWS_ANDROID_ARCH="${WORKFLOWS_ANDROID_ARCH-x86_64}" install "$@"
}

# The regression this file exists for: the first cut called a bare `sdkmanager`,
# which is not on the runners' PATH, so every attempt died with "command not
# found" in milliseconds and the retry loop hid it.
@test "runs the sdkmanager inside the SDK root, not one from PATH" {
  PATH=/usr/bin:/bin install emulator
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(cat "$SDK_LOG")" = "--install emulator --channel=0" ] \
    || fail "unexpected sdkmanager call: $(cat "$SDK_LOG")"
  contains "$output" "Installed: emulator" || fail "unexpected message: $output"
  traced "$output" "Install Android SDK packages (emulator)" || fail "the install was not timed: $output"
}

@test "finds sdkmanager in a versioned cmdline-tools directory" {
  make_sdk cmdline-tools/13.0/bin
  install emulator
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(calls)" -eq 1 ] || fail "expected 1 call, got $(calls)"
}

@test "finds sdkmanager in the retired tools/bin layout" {
  make_sdk tools/bin
  install emulator
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(calls)" -eq 1 ] || fail "expected 1 call, got $(calls)"
}

@test "falls back to ANDROID_SDK_ROOT when ANDROID_HOME is unset" {
  ANDROID_HOME='' ANDROID_SDK_ROOT="$SDK" install emulator
  [ "$status" -eq 0 ] || fail "exited $status: $output"
}

@test "neither ANDROID_HOME nor ANDROID_SDK_ROOT set is fatal" {
  ANDROID_HOME='' ANDROID_SDK_ROOT='' install emulator
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "neither ANDROID_HOME nor ANDROID_SDK_ROOT is set" \
    || fail "unexpected message: $output"
}

@test "retries after purging the download cache, then succeeds" {
  WORKFLOWS_TEST_FAILURES=2 install emulator
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(calls)" -eq 3 ] || fail "expected 3 attempts, got $(calls)"
  contains "$output" "retry 1 of 2" || fail "first retry unannounced: $output"
  contains "$output" "retry 2 of 2" || fail "second retry unannounced: $output"
  # The half-written archive is replayed from this directory, so an unpurged
  # retry fails identically and the retry budget buys nothing.
  [ ! -d "$SDK/.downloadIntermediates" ] \
    || fail "the download cache survived the retry"
}

@test "gives up after ANDROID_SDK_RETRIES retries" {
  WORKFLOWS_TEST_FAILURES=99 ANDROID_SDK_RETRIES=1 install emulator
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  [ "$(calls)" -eq 2 ] || fail "expected 2 attempts, got $(calls)"
  contains "$output" "could not install 'emulator' in 2 attempts" \
    || fail "unexpected message: $output"
}

# A missing binary is a broken runner image, not a flaky download: retrying it
# just burns the budget and buries the real cause.
@test "an SDK root with no sdkmanager fails immediately, without retrying" {
  make_sdk ''
  install emulator
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "no sdkmanager under $SDK" || fail "unexpected message: $output"
  not_contains "$output" "retry" || fail "a missing binary was retried: $output"
}

@test "a call that names no package is a usage error (exit 2)" {
  install
  [ "$status" -eq 2 ] || fail "exited $status: $output"
  contains "$output" "usage:" || fail "unexpected message: $output"
  [ "$(calls)" -eq 0 ] || fail "ran sdkmanager anyway: $(cat "$SDK_LOG")"
}

@test "on a GitHub-hosted runner it takes no lock and installs only what it is asked for" {
  WORKFLOWS_ANDROID_API_LEVEL=34 WORKFLOWS_ANDROID_TARGET=default WORKFLOWS_ANDROID_ARCH=x86_64 RUNNER_ENVIRONMENT=github-hosted install emulator
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(cat "$SDK_LOG")" = "--install emulator --channel=0" ] || fail "sdkmanager: $(cat "$SDK_LOG")"
  [ -z "$(stub_calls flock)" ] && [ ! -e "$SDK/.workflows-sdk.lock" ] || fail "took a lock: $(stub_calls flock)"
}

@test "on a self-hosted runner it installs what android-emulator-runner asks for, holding the shared SDK's lock" {
  self_hosted emulator
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(stub_calls flock)" = 9 ] && [ -f "$SDK/.workflows-sdk.lock" ] || fail "flock: $(stub_calls flock)"
  [ "$(cat "$SDK_LOG")" = "[locked] --install emulator system-images;android-34;default;x86_64 platform-tools platforms;android-34 --channel=0" ] ||
    fail "sdkmanager: $(cat "$SDK_LOG")"
  contains "$output" "the shared Android SDK's lock ($SDK/.workflows-sdk.lock)" || fail "output: $output"
}

@test "on a self-hosted runner the purge between attempts happens under the lock too" {
  mkdir -p "$SDK/.android/cache"
  WORKFLOWS_TEST_FAILURES=1 self_hosted emulator
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(stub_calls flock)" = 9 ] || fail "flock: $(stub_calls flock)"
  [ "$(grep -c '^\[locked\] --install' "$SDK_LOG")" = 2 ] || fail "an attempt outside the lock: $(cat "$SDK_LOG")"
  [ ! -d "$SDK/.downloadIntermediates" ] && [ ! -d "$SDK/.android/cache" ] || fail "not purged"
}

@test "on a self-hosted runner without an API level it locks and installs only what it is asked for" {
  WORKFLOWS_ANDROID_API_LEVEL="" self_hosted emulator
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(cat "$SDK_LOG")" = "[locked] --install emulator --channel=0" ] || fail "sdkmanager: $(cat "$SDK_LOG")"
  self_hosted "platforms;android-34" emulator
  [ "$(tail -n 1 "$SDK_LOG")" = "[locked] --install platforms;android-34 emulator system-images;android-34;default;x86_64 platform-tools --channel=0" ] ||
    fail "a package asked for twice: $(tail -n 1 "$SDK_LOG")"
}

@test "WORKFLOWS_FORCE_RUNNER_SCRIPTS=1 on a self-hosted runner installs as on a GitHub-hosted one" {
  WORKFLOWS_FORCE_RUNNER_SCRIPTS=1 self_hosted emulator
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(cat "$SDK_LOG")" = "--install emulator --channel=0" ] || fail "sdkmanager: $(cat "$SDK_LOG")"
  [ -z "$(stub_calls flock)" ] || fail "took a lock: $(stub_calls flock)"
}

@test "on a self-hosted runner an API level without its target and arch is refused, naming them" {
  WORKFLOWS_ANDROID_TARGET="" WORKFLOWS_ANDROID_ARCH="" self_hosted emulator
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "missing required environment variables: WORKFLOWS_ANDROID_TARGET" && contains "$output" "WORKFLOWS_ANDROID_ARCH" ||
    fail "output: $output"
  [ ! -s "$SDK_LOG" ] || fail "ran sdkmanager anyway: $(cat "$SDK_LOG")"
}

@test "on a self-hosted runner without flock, or a lock it cannot open or take, it fails naming why" {
  local bin="$BATS_TEST_TMPDIR/bare-bin"
  mkdir -p "$bin"
  ln -sf "$(command -v dirname)" "$bin/dirname"
  run env PATH="$bin" RUNNER_ENVIRONMENT=self-hosted ANDROID_HOME="$SDK" HOME="$SDK" "$BASH" "$REPO_ROOT/scripts/ci/android-sdk-install.sh" emulator
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "flock is not on this self-hosted runner's PATH" && contains "$output" "util-linux" || fail "no flock: $output"
  FAKE_FLOCK_FAIL=1 self_hosted emulator
  [ "$status" -eq 1 ] && contains "$output" "could not take the shared Android SDK's lock $SDK/.workflows-sdk.lock" || fail "flock failing: $status $output"
  rm -f "$SDK/.workflows-sdk.lock"
  mkdir "$SDK/.workflows-sdk.lock"
  self_hosted emulator
  [ "$status" -eq 1 ] && contains "$output" "could not open the shared Android SDK's lock $SDK/.workflows-sdk.lock" || fail "unopenable: $status $output"
  [ ! -s "$SDK_LOG" ] || fail "ran sdkmanager without the lock: $(cat "$SDK_LOG")"
}
