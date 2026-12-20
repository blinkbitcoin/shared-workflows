#!/usr/bin/env bats
load test_helper
setup() { source "$REPO_ROOT/scripts/lib/common.sh"; }
@test "gh_output appends key=value to GITHUB_OUTPUT" {
  GITHUB_OUTPUT="$BATS_TEST_TMPDIR/out"; export GITHUB_OUTPUT
  gh_output hash abc123
  run cat "$GITHUB_OUTPUT"; [ "$output" = "hash=abc123" ]
}
@test "gh_output prints to stdout when GITHUB_OUTPUT is unset" {
  unset GITHUB_OUTPUT
  run gh_output hash abc123; [ "$output" = "hash=abc123" ]
}
@test "die exits 1 with an ::error annotation" {
  run die "boom"; [ "$status" -eq 1 ]; [[ "$output" == *"::error::boom"* ]] || fail "assertion failed; output: $output"
}
@test "die_fix carries the remediation and the contract in one annotation" {
  run die_fix "no mise config in /repo" "add a .mise.toml" "60-second-start"
  [ "$status" -eq 1 ] || fail "die_fix must exit 1; status: $status"
  # One annotation, not three: a second ::error:: would detach from the step.
  [ "$(printf '%s\n' "$output" | grep -c '::error::')" -eq 1 ] || fail "expected one annotation: $output"
  contains "$output" "no mise config in /repo" || fail "$output"
  contains "$output" "%0AFix: add a .mise.toml" || fail "the fix is not on its own line: $output"
  contains "$output" "consumer-guide.md#60-second-start" || fail "no contract link: $output"
}
@test "die_fix without an anchor links the guide itself, not a dangling #" {
  run die_fix "something" "do the thing"
  contains "$output" "Contract: https://github.com/blinkbitcoin/shared-workflows/blob/v0/docs/consumer-guide.md" || fail "expected a guide link: $output"
  not_contains "$output" "consumer-guide.md#" || fail "an empty anchor leaked: $output"
}
@test "die_fix escapes a percent sign so it cannot eat the line breaks" {
  # The annotation encoding is percent-based. Escaping %25 after inserting the
  # %0A newlines would turn each of them into a literal "%0A" in the log.
  run die_fix "coverage fell to 90% of the threshold" "raise it"
  contains "$output" "90%25 of the threshold" || fail "$output"
  contains "$output" "%0AFix: raise it" || fail "the newlines did not survive: $output"
}
# A probe for wait_until: fails until it has been called $1 times, counting its
# calls in a file so the count survives however wait_until runs it.
succeeds_on_try() {
  local tries
  printf 'try\n' >> "$BATS_TEST_TMPDIR/tries"
  tries="$(wc -l < "$BATS_TEST_TMPDIR/tries" | tr -d ' ')"
  [ "$tries" -ge "$1" ]
}
tries() { wc -l < "$BATS_TEST_TMPDIR/tries" | tr -d ' '; }
@test "wait_until returns at once when the command succeeds on the first try" {
  wait_until 30 1 succeeds_on_try 1 || fail "wait_until failed on a command that succeeded"
  [ "$(tries)" -eq 1 ] || fail "ran the command $(tries) times"
  [ "$wait_until_elapsed" -le 1 ] || fail "slept before returning: ${wait_until_elapsed}s"
}
@test "wait_until tries again every INTERVAL until the command succeeds, and reports the real time" {
  wait_until 30 1 succeeds_on_try 3 || fail "wait_until gave up on a command that succeeded on try 3"
  [ "$(tries)" -eq 3 ] || fail "ran the command $(tries) times"
  # Two 1s intervals went by; a busy machine may add to that, never take away.
  [ "$wait_until_elapsed" -ge 2 ] || fail "reported ${wait_until_elapsed}s for two intervals"
}
@test "wait_until gives up once SECONDS of real time have passed, not after a count of tries" {
  # Each try costs 1s of its own on top of the 1s interval. A count of
  # SECONDS/INTERVAL tries would wait 6s; the clock stops it at about 3.
  slow_failure() { sleep 1; return 1; }
  if wait_until 3 1 slow_failure; then fail "wait_until succeeded on a command that never did"; fi
  [ "$wait_until_elapsed" -ge 3 ] || fail "gave up before the deadline: ${wait_until_elapsed}s"
  [ "$wait_until_elapsed" -lt 6 ] || fail "waited a count of tries, not the deadline: ${wait_until_elapsed}s"
}
@test "wait_until never sleeps past the deadline when INTERVAL is longer than what is left" {
  if wait_until 2 30 succeeds_on_try 99; then fail "wait_until succeeded on a command that never did"; fi
  [ "$(tries)" -eq 2 ] || fail "expected a try at the start and one at the deadline, ran $(tries)"
  [ "$wait_until_elapsed" -lt 30 ] || fail "slept a whole interval past a 2s deadline: ${wait_until_elapsed}s"
}
@test "wait_until with SECONDS 0 tries exactly once" {
  if wait_until 0 1 succeeds_on_try 99; then fail "wait_until succeeded on a command that never did"; fi
  [ "$(tries)" -eq 1 ] || fail "ran the command $(tries) times"
}
@test "wait_until runs the command in the caller's shell, so a probe can stop the script" {
  run bash -c '
    source "$1/scripts/lib/common.sh"
    gone() { die "the server exited"; }
    wait_until 30 1 gone
    echo "carried on"
  ' _ "$REPO_ROOT"
  [ "$status" -eq 1 ] || fail "a probe that died did not stop the script: $status $output"
  contains "$output" "::error::the server exited" || fail "output: $output"
  not_contains "$output" "carried on" || fail "the script carried on: $output"
}
@test "wait_until refuses a SECONDS or INTERVAL that is not a whole number, a zero INTERVAL and no command" {
  run wait_until soon 1 true
  [ "$status" -eq 1 ] || fail "accepted SECONDS soon: $output"
  contains "$output" "wait_until: SECONDS must be a whole number, got 'soon'" || fail "output: $output"
  run wait_until 5 '' true
  [ "$status" -eq 1 ] || fail "accepted an empty INTERVAL: $output"
  contains "$output" "wait_until: INTERVAL must be a whole number, got ''" || fail "output: $output"
  run wait_until 5 0 true
  [ "$status" -eq 1 ] || fail "accepted INTERVAL 0: $output"
  contains "$output" "wait_until: INTERVAL must be at least 1 second" || fail "output: $output"
  run wait_until 5 1
  [ "$status" -eq 1 ] || fail "accepted no command: $output"
  contains "$output" "wait_until: no command to run" || fail "output: $output"
}
@test "gh_env_once appends key=value once, even called twice with the same GITHUB_ENV" {
  GITHUB_ENV="$BATS_TEST_TMPDIR/env"; export GITHUB_ENV
  : > "$GITHUB_ENV"
  gh_env_once WORKFLOWS_OUT /tmp/out
  gh_env_once WORKFLOWS_OUT /tmp/out
  [ "$(grep -c '^WORKFLOWS_OUT=' "$GITHUB_ENV")" -eq 1 ]
  grep -qxF "WORKFLOWS_OUT=/tmp/out" "$GITHUB_ENV"
}
@test "gh_env_once exports the variable even when GITHUB_ENV is unset" {
  unset GITHUB_ENV
  gh_env_once FOO bar
  [ "$FOO" = "bar" ]
}
@test "gh_env writes the plain form for a plain value and exports it" {
  GITHUB_ENV="$BATS_TEST_TMPDIR/env"; export GITHUB_ENV
  : > "$GITHUB_ENV"
  gh_env WORKFLOWS_SHA deadbeef
  grep -qx 'WORKFLOWS_SHA=deadbeef' "$GITHUB_ENV" || fail "not the plain form: $(cat "$GITHUB_ENV")"
  [ "$WORKFLOWS_SHA" = "deadbeef" ] || fail "gh_env did not export the value"
}
@test "gh_env routes a newline-bearing value through the heredoc form" {
  GITHUB_ENV="$BATS_TEST_TMPDIR/env"; export GITHUB_ENV
  : > "$GITHUB_ENV"
  gh_env NOTES "$(printf 'one\ntwo')"
  head -1 "$GITHUB_ENV" | grep -q '^NOTES<<__workflows_eof_' || fail "not the heredoc form: $(cat "$GITHUB_ENV")"
  delim="$(head -1 "$GITHUB_ENV" | sed 's/^NOTES<<//')"
  [ "$(tail -1 "$GITHUB_ENV")" = "$delim" ] || fail "the block is not closed with its delimiter: $(cat "$GITHUB_ENV")"
  [ "$NOTES" = "$(printf 'one\ntwo')" ] || fail "gh_env did not export the value intact"
}
@test "gh_env_multiline refuses a value carrying its own delimiter" {
  GITHUB_ENV="$BATS_TEST_TMPDIR/env"; export GITHUB_ENV
  : > "$GITHUB_ENV"
  # Seeding RANDOM makes the generated delimiter reproducible *within one
  # process* (bash re-seeds it in a subshell), which is the only way a value can
  # be crafted to contain it - so the whole case runs inside one `bash -c`.
  run bash -c '
    source "$1/scripts/lib/common.sh"
    RANDOM=42; delim="__workflows_eof_${RANDOM}${RANDOM}"
    RANDOM=42; gh_env_multiline NOTES "before
$delim
after"
  ' _ "$REPO_ROOT"
  [ "$status" -ne 0 ] || fail "accepted a value containing the delimiter"
  contains "$output" "heredoc delimiter" || fail "unexpected message: $output"
}
@test "gh_output_multiline appends the heredoc form to GITHUB_OUTPUT, and exports nothing" {
  GITHUB_OUTPUT="$BATS_TEST_TMPDIR/out"; export GITHUB_OUTPUT
  : > "$GITHUB_OUTPUT"
  gh_output_multiline section "$(printf 'one\nsecond=line')"
  head -1 "$GITHUB_OUTPUT" | grep -q '^section<<__workflows_eof_[0-9]*$' || fail "not the heredoc form: $(cat "$GITHUB_OUTPUT")"
  delim="$(head -1 "$GITHUB_OUTPUT" | sed 's/^section<<//')"
  [ "$(sed -n 2,3p "$GITHUB_OUTPUT")" = "$(printf 'one\nsecond=line')" ] || fail "the value is not intact: $(cat "$GITHUB_OUTPUT")"
  [ "$(tail -1 "$GITHUB_OUTPUT")" = "$delim" ] || fail "the block is not closed with its delimiter: $(cat "$GITHUB_OUTPUT")"
  [ "$(wc -l < "$GITHUB_OUTPUT" | tr -d ' ')" -eq 4 ] || fail "extra lines: $(cat "$GITHUB_OUTPUT")"
  [ -z "${section:-}" ] || fail "an output leaked into the environment"
}
@test "gh_output_multiline prints the heredoc form to stdout when GITHUB_OUTPUT is unset" {
  unset GITHUB_OUTPUT
  run gh_output_multiline section "$(printf 'one\ntwo')"
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "${lines[1]}" = "one" ] || fail "the value is not on stdout: $output"
  [ "${lines[2]}" = "two" ] || fail "the value is not on stdout: $output"
  [ "${lines[0]}" = "section<<${lines[3]}" ] || fail "not a closed heredoc record: $output"
}
@test "gh_output_multiline refuses a value carrying its own delimiter" {
  GITHUB_OUTPUT="$BATS_TEST_TMPDIR/out"; export GITHUB_OUTPUT
  : > "$GITHUB_OUTPUT"
  # Same seeding as the gh_env_multiline case above, for the same reason.
  run bash -c '
    source "$1/scripts/lib/common.sh"
    RANDOM=42; delim="__workflows_eof_${RANDOM}${RANDOM}"
    RANDOM=42; gh_output_multiline section "before
$delim
after"
  ' _ "$REPO_ROOT"
  [ "$status" -ne 0 ] || fail "accepted a value containing the delimiter"
  contains "$output" "heredoc delimiter" || fail "unexpected message: $output"
  contains "$output" '$GITHUB_OUTPUT' || fail "the message names the wrong channel: $output"
  [ ! -s "$GITHUB_OUTPUT" ] || fail "something was written anyway: $(cat "$GITHUB_OUTPUT")"
}
@test "warn prints one ::warning:: annotation on stderr, nothing on stdout, and returns 0" {
  err="$(warn "two" "words" 2>&1 >/dev/null)" || fail "warn returned non-zero"
  [ "$err" = "::warning::two words" ] || fail "stderr: $err"
  out="$(warn "quiet" 2>/dev/null)" || fail "warn returned non-zero"
  [ -z "$out" ] || fail "warn wrote to stdout: $out"
}
@test "gh_summary appends each argument as a line to GITHUB_STEP_SUMMARY, and prints nothing" {
  GITHUB_STEP_SUMMARY="$BATS_TEST_TMPDIR/summary.md"; export GITHUB_STEP_SUMMARY
  printf 'before\n' > "$GITHUB_STEP_SUMMARY"
  run gh_summary '## Title' '' 'a line with  two spaces'
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ -z "$output" ] || fail "printed with a summary file set: $output"
  [ "$(cat "$GITHUB_STEP_SUMMARY")" = "before
## Title

a line with  two spaces" ] || fail "summary: $(cat "$GITHUB_STEP_SUMMARY")"
}
@test "gh_summary - appends stdin as it is, and so does gh_summary with no arguments" {
  GITHUB_STEP_SUMMARY="$BATS_TEST_TMPDIR/summary.md"; export GITHUB_STEP_SUMMARY
  printf '| a |\n| b |\n\n' | gh_summary -
  printf 'next\n' | gh_summary
  [ "$(cat "$GITHUB_STEP_SUMMARY")" = "| a |
| b |

next" ] || fail "summary: $(cat "$GITHUB_STEP_SUMMARY")"
  [ "$(tail -c 1 "$GITHUB_STEP_SUMMARY" | od -An -c | tr -d ' ')" = '\n' ] || fail "the trailing newline was lost"
}
@test "gh_summary prints to stdout when GITHUB_STEP_SUMMARY is unset, so a script runs on a laptop" {
  unset GITHUB_STEP_SUMMARY
  run gh_summary '## Title' 'body'
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$output" = "## Title
body" ] || fail "output: $output"
  run bash -c 'source "$1/scripts/lib/common.sh"; printf "piped\n" | gh_summary -' _ "$REPO_ROOT"
  [ "$output" = "piped" ] || fail "stdin form: $output"
}
# A file with a known SHA-256, and fake hashing tools on a PATH of nothing else:
# what is under test is which tool sha256_file asks and how it reads the answer.
# The fakes print a digest that is not the file's, so the output proves which
# tool answered.
hello_file() { hello="$BATS_TEST_TMPDIR/hello.txt"; printf 'hello\n' > "$hello"; }
HELLO_SHA256=5891b5b522d5df086d0ff0b110fbd9d21bb4fc7163af34d08286a2e846f6be03
FAKE_SHASUM=1111111111111111111111111111111111111111111111111111111111111111
FAKE_SHA256SUM=2222222222222222222222222222222222222222222222222222222222222222
hash_on_stubs() { PATH="$BATS_TEST_TMPDIR/stub-bin" run "$BASH" -c 'source "$1/scripts/lib/common.sh"; sha256_file "$2"' _ "$REPO_ROOT" "$1"; }
@test "sha256_file prints the lowercase hex SHA-256 of a file, with the tools this machine has" {
  hello_file
  run sha256_file "$hello"
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$output" = "$HELLO_SHA256" ] || fail "digest: $output"
}
@test "sha256_file uses shasum -a 256 when it is the only tool, as on macOS" {
  hello_file
  stub_cmd shasum "printf '%s  -\n' $FAKE_SHASUM"
  hash_on_stubs "$hello"
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$output" = "$FAKE_SHASUM" ] || fail "digest: $output"
  [ "$(stub_calls shasum)" = "-a 256" ] || fail "shasum was asked: $(stub_calls shasum)"
}
@test "sha256_file uses sha256sum when it is the only tool, as on a Linux image without perl" {
  hello_file
  stub_cmd sha256sum "printf '%s  -\n' $FAKE_SHA256SUM"
  hash_on_stubs "$hello"
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$output" = "$FAKE_SHA256SUM" ] || fail "digest: $output"
  [ "$(stub_calls sha256sum)" = "" ] || fail "sha256sum was given arguments: $(stub_calls sha256sum)"
}
@test "sha256_file prefers shasum when both tools are there" {
  hello_file
  stub_cmd shasum "printf '%s  -\n' $FAKE_SHASUM"
  stub_cmd sha256sum "printf '%s  -\n' $FAKE_SHA256SUM"
  hash_on_stubs "$hello"
  [ "$output" = "$FAKE_SHASUM" ] || fail "digest: $output"
  [ -z "$(stub_calls sha256sum)" ] || fail "sha256sum was asked as well"
}
@test "sha256_file with neither tool dies naming both" {
  hello_file
  stub_cmd unrelated
  hash_on_stubs "$hello"
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "::error::sha256_file: neither shasum nor sha256sum is on PATH" || fail "output: $output"
}
@test "sha256_file dies on a missing file, before asking any tool" {
  stub_cmd shasum "printf '%s  -\n' $FAKE_SHASUM"
  hash_on_stubs "$BATS_TEST_TMPDIR/absent.zip"
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "::error::sha256_file: cannot read $BATS_TEST_TMPDIR/absent.zip" || fail "output: $output"
  [ -z "$(stub_calls shasum)" ] || fail "a tool was asked about a missing file"
}
@test "sha256_file dies on a directory, and with no file at all" {
  run sha256_file "$BATS_TEST_TMPDIR"
  [ "$status" -eq 1 ] || fail "hashed a directory: $output"
  contains "$output" "::error::sha256_file: cannot read $BATS_TEST_TMPDIR" || fail "output: $output"
  run sha256_file
  [ "$status" -eq 1 ] || fail "hashed nothing: $output"
  contains "$output" "::error::sha256_file: no file given" || fail "output: $output"
}
@test "sha256_file dies on a file it cannot read" {
  hello_file
  chmod 000 "$hello"
  # root reads a mode-000 file anyway, which leaves nothing to test.
  if [ -r "$hello" ]; then chmod 644 "$hello"; skip "running as root"; fi
  run sha256_file "$hello"
  chmod 644 "$hello"
  [ "$status" -eq 1 ] || fail "exited $status: $output"
  contains "$output" "::error::sha256_file: cannot read $hello" || fail "output: $output"
}
@test "sha256_file dies when the tool fails, or answers with something that is not a SHA-256" {
  hello_file
  stub_cmd shasum 'echo "shasum: broken" >&2; exit 3'
  hash_on_stubs "$hello"
  [ "$status" -eq 1 ] || fail "a failing tool passed: $output"
  contains "$output" "::error::sha256_file: shasum failed on $hello" || fail "output: $output"
  stub_cmd shasum 'printf "ABC  -\n"'
  hash_on_stubs "$hello"
  [ "$status" -eq 1 ] || fail "a malformed digest passed: $output"
  contains "$output" "::error::sha256_file: no SHA-256 for $hello (the hashing tool printed 'ABC')" || fail "output: $output"
}
# sha256_text hashes a string where sha256_file hashes a file: the same tools,
# the same refusals, the text fed on stdin exactly as given.
text_hash_on_stubs() { PATH="$BATS_TEST_TMPDIR/stub-bin" run "$BASH" -c 'source "$1/scripts/lib/common.sh"; sha256_text "$2"' _ "$REPO_ROOT" "$1"; }
@test "sha256_text prints the lowercase hex SHA-256 of a text as given, with no newline added" {
  run sha256_text hello
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$output" = 2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824 ] || fail "digest: $output"
  run sha256_text ""
  [ "$output" = e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 ] || fail "the empty text: $output"
}
@test "sha256_text asks shasum -a 256, else sha256sum, with the text on stdin" {
  stub_cmd shasum "IFS= read -r -d '' fed; printf '%s|' \"\$fed\" > '$BATS_TEST_TMPDIR/fed'; printf '%s  -\n' $FAKE_SHASUM"
  stub_cmd sha256sum "printf '%s  -\n' $FAKE_SHA256SUM"
  text_hash_on_stubs hello
  [ "$status" -eq 0 ] && [ "$output" = "$FAKE_SHASUM" ] || fail "shasum first: $status $output"
  [ "$(stub_calls shasum)" = "-a 256" ] || fail "shasum was asked: $(stub_calls shasum)"
  [ "$(cat "$BATS_TEST_TMPDIR/fed")" = "hello|" ] || fail "fed: '$(cat "$BATS_TEST_TMPDIR/fed")'"
  rm "$BATS_TEST_TMPDIR/stub-bin/shasum"
  text_hash_on_stubs hello
  [ "$status" -eq 0 ] && [ "$output" = "$FAKE_SHA256SUM" ] || fail "sha256sum alone: $status $output"
}
@test "sha256_text dies with neither tool, a failing tool, a digest that is not one, or not one text" {
  stub_cmd unrelated
  text_hash_on_stubs hello
  [ "$status" -eq 1 ] && contains "$output" "::error::sha256_text: neither shasum nor sha256sum is on PATH" || fail "no tool: $output"
  stub_cmd sha256sum 'exit 3'
  text_hash_on_stubs hello
  [ "$status" -eq 1 ] && contains "$output" "::error::sha256_text: sha256sum failed" || fail "sha256sum failing: $output"
  stub_cmd shasum 'exit 3'
  text_hash_on_stubs hello
  [ "$status" -eq 1 ] && contains "$output" "::error::sha256_text: shasum failed" || fail "shasum failing: $output"
  stub_cmd shasum 'printf "ABC  -\n"'
  text_hash_on_stubs hello
  [ "$status" -eq 1 ] && contains "$output" "::error::sha256_text: no SHA-256 (the hashing tool printed 'ABC')" || fail "malformed: $output"
  run sha256_text
  [ "$status" -eq 1 ] && contains "$output" "::error::sha256_text: give one text (got 0 arguments)" || fail "none: $output"
  run sha256_text a b
  [ "$status" -eq 1 ] && contains "$output" "(got 2 arguments)" || fail "two: $output"
}
@test "consumer_root honours WORKING_DIRECTORY" {
  GITHUB_WORKSPACE="$BATS_TEST_TMPDIR"; WORKING_DIRECTORY=app; export GITHUB_WORKSPACE WORKING_DIRECTORY
  mkdir -p "$BATS_TEST_TMPDIR/app"
  expected="$(cd "$BATS_TEST_TMPDIR/app" && pwd -P)"
  run consumer_root; [ "$output" = "$expected" ]
}

@test "consumer_root names a missing WORKING_DIRECTORY and the fix" {
  GITHUB_WORKSPACE="$BATS_TEST_TMPDIR"; WORKING_DIRECTORY=nope; export GITHUB_WORKSPACE WORKING_DIRECTORY
  run consumer_root
  [ "$status" -eq 1 ] || fail "expected exit 1, got $status: $output"
  contains "$output" "::error::working-directory 'nope' is not a directory under $BATS_TEST_TMPDIR" || fail "output: $output"
  contains "$output" "Fix: Set working-directory" || fail "no fix in: $output"
}

# --- gh_ref_exists -------------------------------------------------------
#
# `gh` is faked with the answers the real one gives (gh 2.x): the SHA on stdout
# for a ref that exists; for any HTTP error exit 1, the error body on stdout
# (even under --jq) and "gh: <message> (HTTP <status>)" on stderr.

fake_gh() {
  local bin="$BATS_TEST_TMPDIR/bin"
  mkdir -p "$bin"
  cat > "$bin/gh" <<'SH'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$WORKFLOWS_TEST_CALLS"
http_error() {
  printf '{"message":"%s","status":"%s"}\n' "$2" "$1"
  printf 'gh: %s (HTTP %s)\n' "$2" "$1" >&2
  exit 1
}
case "$WORKFLOWS_TEST_ANSWER" in
  exists) printf 'cafe1234\n' ;;
  empty) exit 0 ;;
  404) http_error 404 "Not Found" ;;
  401) http_error 401 "Bad credentials" ;;
  403) http_error 403 "API rate limit exceeded for installation" ;;
  500) http_error 500 "Server Error" ;;
  network) printf 'error connecting to api.github.com\ncheck your internet connection\n' >&2; exit 1 ;;
  silent) exit 4 ;;
esac
SH
  chmod +x "$bin/gh"
  PATH="$bin:$PATH"
  WORKFLOWS_TEST_CALLS="$BATS_TEST_TMPDIR/calls"
  : > "$WORKFLOWS_TEST_CALLS"
  WORKFLOWS_TEST_ANSWER="$1"
  GH_REPO=acme/app
  export PATH WORKFLOWS_TEST_CALLS WORKFLOWS_TEST_ANSWER GH_REPO
}

@test "gh_ref_exists is true for a ref GitHub returns, and leaves its commit in gh_ref_sha" {
  fake_gh exists
  gh_ref_exists tags/v1.2.3 || fail "an existing ref read as absent"
  [ "$gh_ref_sha" = cafe1234 ] || fail "gh_ref_sha is '$gh_ref_sha', not the ref's commit"
  run cat "$WORKFLOWS_TEST_CALLS"
  [ "$output" = "api repos/acme/app/git/ref/tags/v1.2.3 --jq .object.sha" ] || fail "wrong lookup: $output"
}

@test "gh_ref_exists is false only for a 404, and leaves no error body in gh_ref_sha" {
  fake_gh 404
  gh_ref_sha=stale
  rc=0
  gh_ref_exists tags/v1.2.3 || rc=$?
  [ "$rc" -eq 1 ] || fail "a 404 must return 1, returned $rc"
  [ -z "$gh_ref_sha" ] || fail "gh_ref_sha kept '$gh_ref_sha' for a missing ref"
}

@test "gh_ref_exists dies on bad credentials, naming the ref, the repository and gh's answer" {
  fake_gh 401
  run gh_ref_exists tags/v1.2.3
  [ "$status" -eq 1 ] || fail "a 401 must be fatal; status: $status"
  [ "$(printf '%s\n' "$output" | grep -c '::error::')" -eq 1 ] || fail "expected one annotation: $output"
  contains "$output" "tags/v1.2.3" || fail "does not name the ref: $output"
  contains "$output" "acme/app" || fail "does not name the repository: $output"
  contains "$output" "Bad credentials (HTTP 401)" || fail "does not carry gh's answer: $output"
  contains "$output" "GH_TOKEN" || fail "no hint about the token: $output"
}

@test "gh_ref_exists dies on a rate limit, not reading it as absent" {
  fake_gh 403
  run gh_ref_exists tags/v1.2.3
  [ "$status" -eq 1 ] || fail "a 403 must be fatal; status: $status"
  contains "$output" "API rate limit exceeded" || fail "$output"
}

@test "gh_ref_exists dies on a server error" {
  fake_gh 500
  run gh_ref_exists tags/v1.2.3
  [ "$status" -eq 1 ] || fail "a 500 must be fatal; status: $status"
  contains "$output" "Server Error (HTTP 500)" || fail "$output"
  contains "$output" "re-run" || fail "no hint to re-run: $output"
}

@test "gh_ref_exists dies when GitHub cannot be reached, keeping the message on one line" {
  fake_gh network
  run gh_ref_exists tags/v1.2.3
  [ "$status" -eq 1 ] || fail "a network failure must be fatal; status: $status"
  contains "$output" "error connecting to api.github.com check your internet connection" \
    || fail "the message is not joined onto the annotation's line: $output"
}

@test "gh_ref_exists dies on a failure gh gives no message for, saying so" {
  fake_gh silent
  run gh_ref_exists tags/v1.2.3
  [ "$status" -eq 1 ] || fail "a silent failure must be fatal; status: $status"
  contains "$output" "gh api exited 4 with no message" || fail "$output"
}

@test "gh_ref_exists dies on a success that carries no commit" {
  fake_gh empty
  run gh_ref_exists tags/v1.2.3
  [ "$status" -eq 1 ] || fail "an empty answer must be fatal; status: $status"
  contains "$output" "without the commit it points at" || fail "$output"
}

@test "gh_ref_exists needs GH_REPO, and asks GitHub nothing without it" {
  fake_gh exists
  GH_REPO=""
  run gh_ref_exists tags/v1.2.3
  [ "$status" -ne 0 ] || fail "an empty GH_REPO must be refused"
  contains "$output" "::error::missing required environment variable: GH_REPO (owner/name)" || fail "$output"
  [ ! -s "$WORKFLOWS_TEST_CALLS" ] || fail "gh was called: $(cat "$WORKFLOWS_TEST_CALLS")"
}

# package_json_has: present 0, absent 1, no package.json 1, a broken one dies.
@test "package_json_has finds a script, in the directory named or the current one" {
  printf '{"scripts":{"check:lint": "oxlint ."}}\n' > "$BATS_TEST_TMPDIR/package.json"
  run package_json_has scripts check:lint "$BATS_TEST_TMPDIR"
  [ "$status" -eq 0 ] || fail "a present script must return 0; status $status: $output"
  cd "$BATS_TEST_TMPDIR"
  run package_json_has scripts check:lint
  [ "$status" -eq 0 ] || fail "the default directory is the current one; status $status: $output"
}
@test "package_json_has returns 1 for an absent, empty or inherited entry, and with no section" {
  printf '{"scripts":{"other":"x","empty":""},"dependencies":["expo"]}\n' > "$BATS_TEST_TMPDIR/package.json"
  for name in check:lint empty constructor toString; do
    run package_json_has scripts "$name" "$BATS_TEST_TMPDIR"
    [ "$status" -eq 1 ] || fail "$name must read as absent; status $status: $output"
    [ -z "$output" ] || fail "absent must be silent: $output"
  done
  run package_json_has devDependencies expo "$BATS_TEST_TMPDIR"
  [ "$status" -eq 1 ] || fail "a missing section must return 1; status $status: $output"
  run package_json_has dependencies expo "$BATS_TEST_TMPDIR"
  [ "$status" -eq 1 ] || fail "a section that is not an object must return 1; status $status: $output"
}
@test "package_json_has looks in each of the comma-separated sections, and only those" {
  printf '{"devDependencies":{"expo":"^55"}}\n' > "$BATS_TEST_TMPDIR/package.json"
  run package_json_has dependencies,devDependencies expo "$BATS_TEST_TMPDIR"
  [ "$status" -eq 0 ] || fail "the second section was not searched; status $status: $output"
  run package_json_has dependencies expo "$BATS_TEST_TMPDIR"
  [ "$status" -eq 1 ] || fail "a section not named was searched; status $status: $output"
}
@test "package_json_has returns 1 when there is no package.json at all" {
  run package_json_has scripts check:lint "$BATS_TEST_TMPDIR/empty-directory"
  [ "$status" -eq 1 ] || fail "no package.json must read as absent; status $status: $output"
  [ -z "$output" ] || fail "absent must be silent: $output"
}
@test "package_json_has dies naming the file and the parse error for a package.json that does not parse" {
  printf '{"scripts":{"check:lint": "oxlint ."},}\n' > "$BATS_TEST_TMPDIR/package.json"
  run package_json_has scripts check:lint "$BATS_TEST_TMPDIR"
  [ "$status" -eq 1 ] || fail "a broken package.json must die; status $status: $output"
  contains "$output" "::error::$BATS_TEST_TMPDIR/package.json is not valid JSON: " || fail "no file or cause: $output"
  contains "$output" 'names "check:lint" under scripts' || fail "the probe is not named: $output"
  [ "${#lines[@]}" -eq 1 ] || fail "the annotation spans lines: $output"
}
@test "package_json_has dies for a package.json that is not an object, or cannot be read" {
  printf 'null\n' > "$BATS_TEST_TMPDIR/package.json"
  run package_json_has scripts x "$BATS_TEST_TMPDIR"
  [ "$status" -eq 1 ] || fail "null must die; status $status: $output"
  contains "$output" "::error::$BATS_TEST_TMPDIR/package.json is not a JSON object" || fail "output: $output"
  printf '["scripts"]\n' > "$BATS_TEST_TMPDIR/package.json"
  run package_json_has scripts x "$BATS_TEST_TMPDIR"
  [ "$status" -eq 1 ] || fail "an array must die; status $status: $output"
  contains "$output" "is not a JSON object" || fail "output: $output"
  mkdir -p "$BATS_TEST_TMPDIR/directory/package.json"
  run package_json_has scripts x "$BATS_TEST_TMPDIR/directory"
  [ "$status" -eq 1 ] || fail "an unreadable package.json must die; status $status: $output"
  contains "$output" "::error::$BATS_TEST_TMPDIR/directory/package.json could not be read: " || fail "output: $output"
}
@test "package_json_has dies when node itself fails, rather than reading it as absent" {
  mkdir -p "$BATS_TEST_TMPDIR/bin"
  printf '#!/usr/bin/env bash\nexit 7\n' > "$BATS_TEST_TMPDIR/bin/node"
  chmod +x "$BATS_TEST_TMPDIR/bin/node"
  PATH="$BATS_TEST_TMPDIR/bin:$PATH" run package_json_has scripts x "$BATS_TEST_TMPDIR"
  [ "$status" -eq 1 ] || fail "a failed node must die; status $status: $output"
  contains "$output" "::error::package_json_has: node exited 7 reading $BATS_TEST_TMPDIR/package.json" || fail "output: $output"
}
@test "package_json_has dies in the calling shell, so an if around it cannot swallow a broken file" {
  printf '{' > "$BATS_TEST_TMPDIR/package.json"
  run bash -c 'set -euo pipefail; source "$1/scripts/lib/common.sh"
    if package_json_has scripts x "$2"; then echo present; else echo absent; fi' _ "$REPO_ROOT" "$BATS_TEST_TMPDIR"
  [ "$status" -eq 1 ] || fail "the die did not stop the caller; status $status: $output"
  not_contains "$output" "absent" || fail "a broken file read as absent: $output"
}
@test "package_json_has takes the name as data, never as code" {
  printf '{"scripts":{"a\\"b`$(touch pwned)":"x"}}\n' > "$BATS_TEST_TMPDIR/package.json"
  cd "$BATS_TEST_TMPDIR"
  run package_json_has scripts 'a"b`$(touch pwned)' "$BATS_TEST_TMPDIR"
  [ "$status" -eq 0 ] || fail "a name with quotes was not found; status $status: $output"
  [ ! -e "$BATS_TEST_TMPDIR/pwned" ] || fail "the name was evaluated"
}
@test "require_env returns quietly when every variable is set" {
  WORKFLOWS_A=one WORKFLOWS_B=two run require_env WORKFLOWS_A "WORKFLOWS_B:a hint"
  [ "$status" -eq 0 ] || fail "set variables were refused: $output"
  [ -z "$output" ] || fail "expected no output: $output"
}
@test "require_env names the one missing variable in an ::error:: annotation" {
  unset WORKFLOWS_A
  WORKFLOWS_B=two run require_env WORKFLOWS_A WORKFLOWS_B
  [ "$status" -eq 1 ] || fail "expected exit 1, got $status: $output"
  [ "$output" = "::error::missing required environment variable: WORKFLOWS_A" ] || fail "unexpected message: $output"
}
@test "require_env names every missing variable at once, each with its hint" {
  unset WORKFLOWS_A WORKFLOWS_C WORKFLOWS_D
  WORKFLOWS_B=two run require_env "WORKFLOWS_A:owner/name" WORKFLOWS_B WORKFLOWS_C "WORKFLOWS_D:the file, e.g. ci.yml: a colon stays"
  [ "$status" -eq 1 ] || fail "expected exit 1, got $status: $output"
  [ "$(printf '%s\n' "$output" | grep -c '::error::')" -eq 1 ] || fail "expected one annotation: $output"
  [ "$output" = "::error::missing required environment variables: WORKFLOWS_A (owner/name), WORKFLOWS_C, WORKFLOWS_D (the file, e.g. ci.yml: a colon stays)" ] ||
    fail "unexpected message: $output"
}
@test "require_env counts a set but empty variable as missing" {
  WORKFLOWS_A="" run require_env WORKFLOWS_A
  [ "$status" -eq 1 ] || fail "an empty variable passed: $output"
  [ "$output" = "::error::missing required environment variable: WORKFLOWS_A" ] || fail "unexpected message: $output"
}
@test "require_env stops a script under set -u, with no unbound-variable error" {
  run env -u WORKFLOWS_A bash -c 'set -euo pipefail; source "$1"; require_env WORKFLOWS_A; echo REACHED' _ "$REPO_ROOT/scripts/lib/common.sh"
  [ "$status" -eq 1 ] || fail "expected exit 1, got $status: $output"
  contains "$output" "::error::missing required environment variable: WORKFLOWS_A" || fail "unexpected message: $output"
  not_contains "$output" "unbound variable" || fail "set -u tripped on the indirect read: $output"
  not_contains "$output" "REACHED" || fail "the script carried on: $output"
}
@test "require_env and require_uint refuse a name that is not an identifier, without evaluating it" {
  run require_env 'A[$(touch "$BATS_TEST_TMPDIR/ran")]'
  [ "$status" -eq 1 ] || fail "expected exit 1, got $status: $output"
  contains "$output" "is not a variable name" || fail "unexpected message: $output"
  [ ! -e "$BATS_TEST_TMPDIR/ran" ] || fail "the name was evaluated"
  run require_uint '1BAD'
  [ "$status" -eq 1 ] || fail "require_uint accepted a bad name: $output"
  contains "$output" "::error::require_env: '1BAD' is not a variable name" || fail "unexpected message: $output"
}
@test "require_uint accepts non-negative integers, zero included" {
  WORKFLOWS_A=0 WORKFLOWS_B=42 run require_uint WORKFLOWS_A WORKFLOWS_B
  [ "$status" -eq 0 ] || fail "valid integers were refused: $output"
  [ -z "$output" ] || fail "expected no output: $output"
}
@test "require_uint refuses an unset variable, naming it" {
  unset WORKFLOWS_A
  run require_uint WORKFLOWS_A
  [ "$status" -eq 1 ] || fail "an unset variable passed: $output"
  [ "$output" = "::error::WORKFLOWS_A must be a non-negative integer (got nothing: unset or empty)" ] || fail "unexpected message: $output"
}
@test "require_uint refuses an empty variable, with its hint" {
  WORKFLOWS_A="" run require_uint "WORKFLOWS_A:the suite bound in minutes"
  [ "$status" -eq 1 ] || fail "an empty variable passed: $output"
  [ "$output" = "::error::WORKFLOWS_A (the suite bound in minutes) must be a non-negative integer (got nothing: unset or empty)" ] || fail "unexpected message: $output"
}
@test "require_uint refuses a negative, a non-numeric and a spaced value, naming each value" {
  local value
  for value in -1 abc '1 2' ' 3' 1.5; do
    WORKFLOWS_A="$value" run require_uint WORKFLOWS_A
    [ "$status" -eq 1 ] || fail "'$value' passed: $output"
    [ "$output" = "::error::WORKFLOWS_A must be a non-negative integer (got '$value')" ] || fail "unexpected message for '$value': $output"
  done
}
@test "require_uint names every bad variable in one annotation" {
  unset WORKFLOWS_C
  WORKFLOWS_A=x WORKFLOWS_B=7 run require_uint WORKFLOWS_A WORKFLOWS_B WORKFLOWS_C
  [ "$status" -eq 1 ] || fail "expected exit 1: $output"
  [ "$output" = "::error::WORKFLOWS_A must be a non-negative integer (got 'x'); WORKFLOWS_C must be a non-negative integer (got nothing: unset or empty)" ] ||
    fail "unexpected message: $output"
}

# retry_command: a counting command that fails its first $1 runs with status
# $2, then prints and succeeds. The count lives in a file: `run` is a subshell.
flaky() {
  local runs
  runs=$(( $(cat "$BATS_TEST_TMPDIR/runs" 2>/dev/null || printf 0) + 1 ))
  printf '%s\n' "$runs" > "$BATS_TEST_TMPDIR/runs"
  [ "$runs" -gt "$1" ] || return "$2"
  printf 'done on run %s\n' "$runs"
}
runs() { cat "$BATS_TEST_TMPDIR/runs"; }
# A sleep that records its argument instead of waiting.
recording_sleep() {
  bin="$BATS_TEST_TMPDIR/bin"
  mkdir -p "$bin"
  printf '#!/usr/bin/env bash\nprintf "sleep %%s\\n" "$*" >> "%s/sleeps"\n' "$BATS_TEST_TMPDIR" > "$bin/sleep"
  chmod +x "$bin/sleep"
}
@test "retry_command runs a command that succeeds once, and keeps its stdout" {
  run retry_command 3 0 -- flaky 0 1
  [ "$status" -eq 0 ] || fail "status $status: $output"
  [ "$(runs)" -eq 1 ] || fail "ran $(runs) times"
  [ "$output" = "done on run 1" ] || fail "stdout changed: $output"
}
@test "retry_command runs the command again after a failure, logging each failed attempt" {
  run retry_command 3 0 -- flaky 2 7
  [ "$status" -eq 0 ] || fail "status $status: $output"
  [ "$(runs)" -eq 3 ] || fail "ran $(runs) times"
  contains "$output" "attempt 1 of 3 failed with exit status 7: flaky - retrying in 0s" || fail "$output"
  contains "$output" "attempt 2 of 3 failed with exit status 7: flaky - retrying in 0s" || fail "$output"
  contains "$output" "done on run 3" || fail "$output"
}
@test "retry_command gives up after ATTEMPTS and returns the last exit status" {
  run retry_command 2 0 -- flaky 5 9
  [ "$status" -eq 9 ] || fail "expected 9, got $status: $output"
  [ "$(runs)" -eq 2 ] || fail "ran $(runs) times"
  contains "$output" "attempt 2 of 2 failed with exit status 9: flaky - giving up" || fail "$output"
  not_contains "$output" "done on run" || fail "$output"
}
@test "retry_command with one attempt runs once and does not retry" {
  run retry_command 1 0 -- flaky 5 4
  [ "$status" -eq 4 ] || fail "expected 4, got $status: $output"
  [ "$(runs)" -eq 1 ] || fail "ran $(runs) times"
}
@test "retry_command sleeps DELAY_SECONDS between attempts, not after the last" {
  recording_sleep
  PATH="$bin:$PATH" run retry_command 3 4 -- flaky 5 1
  [ "$status" -eq 1 ] || fail "status $status: $output"
  [ "$(cat "$BATS_TEST_TMPDIR/sleeps")" = "$(printf 'sleep 4\nsleep 4')" ] || fail "sleeps: $(cat "$BATS_TEST_TMPDIR/sleeps")"
  contains "$output" "retrying in 4s" || fail "$output"
}
@test "WORKFLOWS_RETRY_DELAY_SECONDS replaces the caller's delay" {
  recording_sleep
  WORKFLOWS_RETRY_DELAY_SECONDS=0 PATH="$bin:$PATH" run retry_command 2 30 -- flaky 1 1
  [ "$status" -eq 0 ] || fail "status $status: $output"
  [ "$(cat "$BATS_TEST_TMPDIR/sleeps")" = "sleep 0" ] || fail "sleeps: $(cat "$BATS_TEST_TMPDIR/sleeps")"
}
@test "retry_command refuses an ATTEMPTS that is not a positive integer" {
  for bad in "" abc -1 1.5 0; do
    run retry_command "$bad" 0 -- true
    [ "$status" -eq 1 ] || fail "accepted ATTEMPTS '$bad': $output"
    contains "$output" "::error::retry_command: ATTEMPTS must" || fail "ATTEMPTS '$bad': $output"
    contains "$output" "usage: retry_command ATTEMPTS DELAY_SECONDS -- COMMAND" || fail "no usage for '$bad': $output"
  done
}
@test "retry_command refuses a DELAY_SECONDS that is not a whole number" {
  for bad in "" soon -2 0.5; do
    run retry_command 3 "$bad" -- true
    [ "$status" -eq 1 ] || fail "accepted DELAY_SECONDS '$bad': $output"
    contains "$output" "::error::retry_command: DELAY_SECONDS must be a whole number of seconds" || fail "DELAY_SECONDS '$bad': $output"
  done
}
@test "retry_command refuses a WORKFLOWS_RETRY_DELAY_SECONDS that is not a whole number" {
  WORKFLOWS_RETRY_DELAY_SECONDS=later run retry_command 3 0 -- true
  [ "$status" -eq 1 ] || fail "accepted the override: $output"
  contains "$output" "::error::retry_command: WORKFLOWS_RETRY_DELAY_SECONDS must be a whole number of seconds (got 'later')" || fail "$output"
}
@test "retry_command needs -- before the command, and a command after it" {
  run retry_command 3 0 flaky 0 1
  [ "$status" -eq 1 ] || fail "ran without --: $output"
  contains "$output" "::error::retry_command: expected -- before the command" || fail "$output"
  [ ! -f "$BATS_TEST_TMPDIR/runs" ] || fail "ran the command anyway"
  run retry_command 3 0 --
  [ "$status" -eq 1 ] || fail "ran with no command: $output"
  contains "$output" "::error::retry_command: no command to run" || fail "$output"
}
# group / endgroup. The fixed clocks below unset EPOCHREALTIME first: bash 5
# drops its special meaning once it is unset, so the test can then set it like
# any variable, and the arithmetic is checked to the tenth on every bash.
trace_line_pattern='^trace: (.+) ([0-9]+(\.[0-9])?)s$'
@test "group and endgroup print the markers on stdout and a trace line on stderr" {
  unset GITHUB_STEP_SUMMARY
  group "Pod install" > "$BATS_TEST_TMPDIR/out" 2> "$BATS_TEST_TMPDIR/err"
  endgroup >> "$BATS_TEST_TMPDIR/out" 2>> "$BATS_TEST_TMPDIR/err"
  [ "$(cat "$BATS_TEST_TMPDIR/out")" = "::group::Pod install
::endgroup::" ] || fail "stdout: $(cat "$BATS_TEST_TMPDIR/out")"
  err="$(cat "$BATS_TEST_TMPDIR/err")"
  [[ "$err" =~ $trace_line_pattern ]] || fail "not a trace line: $err"
  [ "${BASH_REMATCH[1]}" = "Pod install" ] || fail "name: ${BASH_REMATCH[1]}"
}
@test "endgroup reports the time between the two to a tenth of a second, whatever the locale's decimal separator" {
  unset EPOCHREALTIME GITHUB_STEP_SUMMARY
  EPOCHREALTIME=100,250000
  group "Boot simulator" > /dev/null
  EPOCHREALTIME=102.000000
  err="$(endgroup 2>&1 >/dev/null)" || fail "endgroup failed"
  [ "$err" = "trace: Boot simulator 1.8s" ] || fail "trace: $err"
}
@test "a second group closes and times the first, since GitHub does not nest groups" {
  unset EPOCHREALTIME GITHUB_STEP_SUMMARY
  EPOCHREALTIME=10.000000
  group first > "$BATS_TEST_TMPDIR/out" 2> "$BATS_TEST_TMPDIR/err"
  EPOCHREALTIME=12.500000
  group second >> "$BATS_TEST_TMPDIR/out" 2>> "$BATS_TEST_TMPDIR/err"
  EPOCHREALTIME=13.040000
  endgroup >> "$BATS_TEST_TMPDIR/out" 2>> "$BATS_TEST_TMPDIR/err"
  [ "$(cat "$BATS_TEST_TMPDIR/out")" = "::group::first
::endgroup::
::group::second
::endgroup::" ] || fail "stdout: $(cat "$BATS_TEST_TMPDIR/out")"
  [ "$(cat "$BATS_TEST_TMPDIR/err")" = "trace: first 2.5s
trace: second 0.5s" ] || fail "stderr: $(cat "$BATS_TEST_TMPDIR/err")"
}
@test "endgroup with no group open prints its marker and nothing else" {
  unset GITHUB_STEP_SUMMARY
  run endgroup
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$output" = "::endgroup::" ] || fail "output: $output"
  group once > /dev/null
  endgroup > /dev/null 2>&1
  run endgroup
  [ "$output" = "::endgroup::" ] || fail "a closed group was timed again: $output"
}
@test "endgroup writes the Timings heading once per summary file, then a row per phase" {
  unset EPOCHREALTIME
  GITHUB_STEP_SUMMARY="$BATS_TEST_TMPDIR/summary.md"; export GITHUB_STEP_SUMMARY
  printf 'before\n' > "$GITHUB_STEP_SUMMARY"
  EPOCHREALTIME=100.000000; group "Pod install" > /dev/null
  EPOCHREALTIME=352.300000; endgroup > "$BATS_TEST_TMPDIR/out" 2> /dev/null
  EPOCHREALTIME=400.000000; group "Fast | odd name" > /dev/null
  EPOCHREALTIME=412.040000; endgroup >> "$BATS_TEST_TMPDIR/out" 2> /dev/null
  EPOCHREALTIME=0.000000; group "Archive" > /dev/null
  EPOCHREALTIME=3725.000000; endgroup >> "$BATS_TEST_TMPDIR/out" 2> /dev/null
  [ "$(cat "$BATS_TEST_TMPDIR/out")" = "::endgroup::
::endgroup::
::endgroup::" ] || fail "printed more than the markers: $(cat "$BATS_TEST_TMPDIR/out")"
  [ "$(cat "$GITHUB_STEP_SUMMARY")" = "before

### Timings

| Phase | Time |
|---|---|
| Pod install | 4m 12s |
| Fast \| odd name | 12s |
| Archive | 1h 2m 5s |" ] || fail "summary: $(cat "$GITHUB_STEP_SUMMARY")"
}
@test "endgroup writes nothing but its marker to stdout when GITHUB_STEP_SUMMARY is unset" {
  unset GITHUB_STEP_SUMMARY
  group quiet > /dev/null
  out="$(endgroup 2>/dev/null)" || fail "endgroup failed"
  [ "$out" = "::endgroup::" ] || fail "stdout: $out"
}
@test "without EPOCHREALTIME (bash 3.2, macOS's /bin/bash) the clock is bash's whole SECONDS" {
  # Unset in a subshell: bats times each test with EPOCHREALTIME in this very
  # process, and under bash 5.3 an empty one kills it before it reports.
  err="$(
    unset EPOCHREALTIME GITHUB_STEP_SUMMARY
    SECONDS=1000
    group "Install app on simulator" > /dev/null
    SECONDS=1004
    endgroup 2>&1 >/dev/null
  )" || fail "endgroup failed"
  # SECONDS counts on from each assignment, so a second may tick between the
  # assignment and endgroup's read of it.
  case "$err" in
    "trace: Install app on simulator 4.0s" | "trace: Install app on simulator 5.0s") ;;
    *) fail "trace: $err" ;;
  esac
  run /bin/bash -c 'source "$1/scripts/lib/common.sh"; unset GITHUB_STEP_SUMMARY; group "Under /bin/bash"; endgroup' _ "$REPO_ROOT"
  [ "$status" -eq 0 ] || fail "/bin/bash exited $status: $output"
  [[ "${output##*$'\n'}" =~ $trace_line_pattern ]] || fail "/bin/bash: $output"
  run env PATH="$BATS_TEST_TMPDIR/nothing" /bin/bash -c 'source "$1/scripts/lib/common.sh"; unset EPOCHREALTIME GITHUB_STEP_SUMMARY; group "No tools"; endgroup' _ "$REPO_ROOT"
  [ "$status" -eq 0 ] || fail "needed a tool on PATH: $output"
  [ "${output##*$'\n'}" = "trace: No tools 0.0s" ] || fail "with no PATH: $output"
}
@test "traced (test_helper.bash) finds a timed group, and not one that was opened but never timed" {
  unset GITHUB_STEP_SUMMARY
  out="$({ group "Pod install"; echo "pods"; endgroup; } 2>&1)"
  traced "$out" "Pod install" || fail "missed a timed group: $out"
  ! traced "$out" "Pod" || fail "matched a prefix of the name: $out"
  ! traced "::group::Pod install" "Pod install" || fail "matched a group with no trace line"
  ! traced "trace: Pod install 1.0s" "Pod install" || fail "matched a trace line with no group"
}
@test "endgroup never reports a negative time when the clock steps back" {
  unset EPOCHREALTIME GITHUB_STEP_SUMMARY
  EPOCHREALTIME=50.000000; group "Clock stepped back" > /dev/null
  EPOCHREALTIME=49.000000
  err="$(endgroup 2>&1 >/dev/null)" || fail "endgroup failed"
  [ "$err" = "trace: Clock stepped back 0.0s" ] || fail "trace: $err"
}
@test "summary_beyond_timings (test_helper.bash) keeps what a script wrote besides its timings" {
  GITHUB_STEP_SUMMARY="$BATS_TEST_TMPDIR/summary.md"; export GITHUB_STEP_SUMMARY
  : > "$GITHUB_STEP_SUMMARY"
  group one > /dev/null; endgroup > /dev/null 2>&1
  [ -z "$(summary_beyond_timings "$GITHUB_STEP_SUMMARY")" ] || fail "timings left over: $(summary_beyond_timings "$GITHUB_STEP_SUMMARY")"
  gh_summary '### Checks' '' '| a | b |'
  group two > /dev/null; endgroup > /dev/null 2>&1
  [ "$(summary_beyond_timings "$GITHUB_STEP_SUMMARY")" = "### Checks
| a | b |" ] || fail "kept: $(summary_beyond_timings "$GITHUB_STEP_SUMMARY")"
}
@test "endgroup starts the Timings table again when something else was written to the summary since its last row" {
  unset EPOCHREALTIME
  GITHUB_STEP_SUMMARY="$BATS_TEST_TMPDIR/summary.md"; export GITHUB_STEP_SUMMARY
  : > "$GITHUB_STEP_SUMMARY"
  EPOCHREALTIME=0.000000; group one > /dev/null
  EPOCHREALTIME=2.000000; endgroup > /dev/null 2>&1
  gh_summary '| check | passed |'
  EPOCHREALTIME=2.000000; group two > /dev/null
  EPOCHREALTIME=5.000000; endgroup > /dev/null 2>&1
  [ "$(cat "$GITHUB_STEP_SUMMARY")" = "
### Timings

| Phase | Time |
|---|---|
| one | 2s |
| check | passed |

### Timings

| Phase | Time |
|---|---|
| two | 3s |" ] || fail "summary: $(cat "$GITHUB_STEP_SUMMARY")"
}

@test "version_at_least compares dotted versions part by part, as numbers" {
  source "$REPO_ROOT/scripts/lib/common.sh"
  version_at_least 27.2 27.2 || fail "equal is at least"
  version_at_least 27.10 27.2 || fail "27.10 is newer than 27.2"
  version_at_least 28 27.2 || fail "a missing part is 0, and a newer major wins"
  version_at_least 27.2.1 27.2 || fail "a longer newer version"
  version_at_least 27.0 27 || fail "27.0 is 27"
  version_at_least 08.1 8.1 || fail "a leading zero is not octal"
  run version_at_least 27.1 27.2
  [ "$status" -eq 1 ] || fail "27.1 is older than 27.2: status $status"
  run version_at_least 26.9.9 27
  [ "$status" -eq 1 ] || fail "an older major: status $status"
  for bad in '' 27.x .27 27. 27..2 'Xcode 27'; do
    run version_at_least "$bad" 27
    [ "$status" -eq 2 ] || fail "have '$bad' is not a version: status $status"
    run version_at_least 27 "$bad"
    [ "$status" -eq 2 ] || fail "want '$bad' is not a version: status $status"
  done
}

# at_exit COMMAND is `trap COMMAND EXIT` that keeps the script's own status.
# macOS's /bin/bash 3.2 runs an EXIT trap after an unset variable (set -u) or
# a ${name:?} has stopped the script with $? set to 0, and the script then
# exits 0: a script that crashed reports success. Each case runs a script
# file, as a caller does, on every bash this machine has: the one on PATH,
# macOS's /bin/bash 3.2 and Homebrew's, where they exist. at_exit holds them
# all to the same rule, so Linux CI runs what a Mac does.
at_exit_script() { # BODY
  printf '#!/usr/bin/env bash\nset -euo pipefail\nsource "%s/scripts/lib/common.sh"\n%s\n' \
    "$REPO_ROOT" "$1" > "$BATS_TEST_TMPDIR/at-exit.sh"
}
# Every bash on this machine, one path each.
at_exit_shells() {
  local shell
  command -v bash
  for shell in /bin/bash /usr/local/bin/bash /opt/homebrew/bin/bash; do
    [ ! -x "$shell" ] || [ "$shell" -ef "$(command -v bash)" ] || printf '%s\n' "$shell"
  done
}

@test "at_exit runs its command and keeps a script's exit status: 0, or the one exit gave" {
  local shell
  while IFS= read -r shell; do
    at_exit_script 'at_exit "echo cleaned"
echo work
exit'
    run "$shell" "$BATS_TEST_TMPDIR/at-exit.sh"
    [ "$status" -eq 0 ] || fail "$shell: status $status: $output"
    [ "$output" = $'work\ncleaned' ] || fail "$shell: the command did not run last: $output"
    at_exit_script 'at_exit "echo cleaned"
exit 3'
    run "$shell" "$BATS_TEST_TMPDIR/at-exit.sh"
    [ "$status" -eq 3 ] || fail "$shell: exit 3 became $status: $output"
    [ "$output" = cleaned ] || fail "$shell: $output"
  done <<< "$(at_exit_shells)"
}

@test "at_exit's command sees the status as \$? and as at_exit_status, and its own failure changes nothing" {
  local shell
  while IFS= read -r shell; do
    at_exit_script 'cleanup() { local status=$?; echo "saw $status $at_exit_status"; false; echo "carried on"; }
at_exit cleanup
exit 4'
    run "$shell" "$BATS_TEST_TMPDIR/at-exit.sh"
    [ "$status" -eq 4 ] || fail "$shell: status $status: $output"
    [ "$output" = $'saw 4 4\ncarried on' ] || fail "$shell: $output"
  done <<< "$(at_exit_shells)"
}

@test "an exit in at_exit's command decides the status" {
  local shell
  while IFS= read -r shell; do
    at_exit_script 'at_exit "exit 0"
false'
    run "$shell" "$BATS_TEST_TMPDIR/at-exit.sh"
    [ "$status" -eq 0 ] || fail "$shell: status $status: $output"
  done <<< "$(at_exit_shells)"
}

@test "a failing command stops the script with its status, and at_exit's command still runs" {
  local shell
  while IFS= read -r shell; do
    at_exit_script 'at_exit "echo cleaned"
(exit 5)
echo never'
    run "$shell" "$BATS_TEST_TMPDIR/at-exit.sh"
    [ "$status" -eq 5 ] || fail "$shell: status $status: $output"
    [ "$output" = cleaned ] || fail "$shell: $output"
  done <<< "$(at_exit_shells)"
}

@test "an unset variable or a \${name:?} that stops the script fails it, on every bash, 3.2 included" {
  local shell body
  while IFS= read -r shell; do
    for body in 'echo "$no_such_variable"' 'f() { echo "${1:?f needs an argument}"; }
f'; do
      at_exit_script "at_exit 'echo cleaned'
$body
exit"
      run "$shell" "$BATS_TEST_TMPDIR/at-exit.sh"
      [ "$status" -eq 1 ] || fail "$shell: a script stopped by $body exited $status: $output"
      [[ "$output" == *cleaned* ]] || fail "$shell: the command did not run: $output"
    done
  done <<< "$(at_exit_shells)"
}

@test "an exit anywhere is a clean end, and ending without one fails, saying why, on every bash" {
  local shell
  while IFS= read -r shell; do
    at_exit_script 'at_exit "echo cleaned"
f() { [ -n "" ] || exit 0; echo never; }
f'
    run "$shell" "$BATS_TEST_TMPDIR/at-exit.sh"
    [ "$status" -eq 0 ] || fail "$shell: an exit 0 inside a function was not a clean end: $status: $output"
    at_exit_script 'at_exit "echo cleaned"
echo work'
    run "$shell" "$BATS_TEST_TMPDIR/at-exit.sh"
    [ "$status" -eq 1 ] || fail "$shell: a script that ended without exit was taken as clean: $status: $output"
    [[ "$output" == *"::error::"*"ended without exit"* ]] || fail "$shell: no reason given: $output"
    [[ "$output" == *cleaned* ]] || fail "$shell: the command did not run: $output"
  done <<< "$(at_exit_shells)"
}

@test "a subshell that calls at_exit is held to the same rule, and its parent's own exit is its own" {
  local shell
  while IFS= read -r shell; do
    at_exit_script 'at_exit "echo parent"
( at_exit "echo child"; echo work ) || echo "child failed $?"
( at_exit "echo child2"; exit 0 )
exit'
    run "$shell" "$BATS_TEST_TMPDIR/at-exit.sh"
    [ "$status" -eq 0 ] || fail "$shell: status $status: $output"
    [[ "$output" == *$'work\n'*"ended without exit"*$'child\nchild failed 1\nchild2\nparent' ]] || fail "$shell: $output"
  done <<< "$(at_exit_shells)"
}
