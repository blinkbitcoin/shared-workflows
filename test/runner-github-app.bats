#!/usr/bin/env bats
# Every assertion ends in `|| fail "..."` - see test_helper.bash.
# scripts/runner/github-app.sh: the App JWT, the installation token, the
# just-in-time configuration, the runner group lookup and unregistering, against
# fake security and curl on PATH and a throwaway RSA key.

load test_helper
bats_require_minimum_version 1.5.0

setup() {
  SCRIPT="$REPO_ROOT/scripts/runner/github-app.sh"
  # The macOS layer reads the key from the keychain (the fake security below).
  export RUNNER_PLATFORM_LAYER="$REPO_ROOT/scripts/runner/platform/macos.sh"
  CONFIG="$BATS_TEST_TMPDIR/home/runner.env"
  mkdir -p "$BATS_TEST_TMPDIR/home"
  write_config https://github.com/example ""
  openssl genrsa -out "$BATS_TEST_TMPDIR/key.pem" 2048 2> /dev/null
  KEY_B64="$(openssl base64 -A -in "$BATS_TEST_TMPDIR/key.pem")"
  export KEY_B64 WORKFLOWS_RETRY_DELAY_SECONDS=0
  stub_cmd security 'printf "%s" "$KEY_B64"'
  # mktemp is told to make its directory under TMPDIR (macOS ignores TMPDIR
  # for a bare `mktemp -d`), so the script's work directory is one place.
  stub_cmd mktemp '[ "$*" = "-d" ] || exec /usr/bin/mktemp "$@"
exec /usr/bin/mktemp -d "$TMPDIR/work.XXXXXX"'
  # openssl does the base64 and the signing, so a key file would have to exist
  # when it runs; the fake looks for one at every call, then runs the real tool.
  OPENSSL_REAL="$(command -v openssl)"
  export OPENSSL_REAL
  stub_cmd openssl 'grep -rlE "PRIVATE KEY|LS0tLS1CRUdJTi" "$TMPDIR" >> "$BATS_TEST_TMPDIR/key-files" 2> /dev/null || true
exec "$OPENSSL_REAL" "$@"'
  # curl answers by method and URL: TOKEN_STATUS, JIT_STATUS, LIST_STATUS and
  # DELETE_STATUS choose the HTTP status. It writes the body to the -o file,
  # prints the status for -w, and saves its stdin and request body.
  stub_cmd curl - << 'BODY'
out="" url="" method=""
while [ "$#" -gt 0 ]; do
  case "$1" in
    -o) out="$2"; shift ;;
    -X) method="$2"; shift ;;
    --data) cat "${2#@}" >> "$BATS_TEST_TMPDIR/bodies"; echo >> "$BATS_TEST_TMPDIR/bodies"; shift ;;
    http*) url="$1" ;;
  esac
  shift
done
n=$(($(wc -l < "$STUB_CURL_LOG")))
# Every file holding a private key, while the script runs, in its work
# directory (where the -o file is) or under its TMPDIR.
grep -rl "PRIVATE KEY" "${out%/*}" "$TMPDIR" >> "$BATS_TEST_TMPDIR/key-files" 2> /dev/null || true
cat > "$BATS_TEST_TMPDIR/curl-stdin.$n"
[ -n "${TOKEN_BODY:-}" ] || TOKEN_BODY='{"token":"ghs_installationtoken"}'
[ -n "${JIT_BODY:-}" ] || JIT_BODY='{"encoded_jit_config":"ENCODED=="}'
[ -n "${LIST_BODY:-}" ] || LIST_BODY='{"runners":[{"id":5,"name":"mini-slot1-a"},{"id":6,"name":"other-1"},{"id":7,"name":"mini-slot2-b"}]}'
case "$method $url" in
  "POST "*/access_tokens) status="${TOKEN_STATUS:-201}"; body="$TOKEN_BODY" ;;
  "POST "*/generate-jitconfig) status="${JIT_STATUS:-201}"; body="$JIT_BODY" ;;
  "GET "*/runner-groups*) status=200; body='{"runner_groups":[{"id":1,"name":"Default"},{"id":12,"name":"ios"}]}' ;;
  "GET "*/runners*)
    status="${LIST_STATUS:-200}"; body="$LIST_BODY"
    # LIST_PAGES: a directory holding page N's body as the file N.
    [ -z "${LIST_PAGES:-}" ] || body="$(cat "$LIST_PAGES/${url##*page=}" 2>/dev/null || echo '{"runners":[]}')" ;;
  "DELETE "*/runners/*) status="${DELETE_STATUS:-204}"; body='' ;;
  *) status=404; body='{}' ;;
esac
printf '%s' "$body" > "$out"
printf '%s' "$status"
[ "$status" -lt 400 ] || exit 22
BODY
  STUB_CURL_LOG="$(stub_log curl)"
  export STUB_CURL_LOG
  # The script's own temporary files go here, apart from the test's key.pem.
  export TMPDIR="$BATS_TEST_TMPDIR/tmp"
  mkdir -p "$TMPDIR"
}

# write_config URL GROUP - a complete configuration for URL and runner group GROUP.
write_config() {
  cat > "$CONFIG" << EOF
RUNNER_URL=$1
RUNNER_NAME=mini
RUNNER_LABELS=a, b
RUNNER_GROUP=$2
RUNNER_APP_ID=4242
RUNNER_APP_INSTALLATION_ID=7
EOF
}

app() { run --separate-stderr bash "$SCRIPT" --config "$CONFIG" "$@"; }

@test "the private key is never written to a file, during the run or after it" {
  app jit runner-1
  [ "$status" -eq 0 ] || fail "failed: $output $stderr"
  [ ! -s "$BATS_TEST_TMPDIR/key-files" ] || fail "a key file existed while the script ran: $(cat "$BATS_TEST_TMPDIR/key-files")"
  [ -z "$(grep -rl "PRIVATE KEY" "$TMPDIR" 2> /dev/null)" ] || fail "a key file is left under $TMPDIR"
  [ "$(stub_calls curl | wc -l | tr -d ' ')" -ge 1 ] || fail "curl never ran, so the check saw nothing"
  contains "$(stub_calls openssl)" "dgst -sha256 -sign" || fail "openssl never signed, so the check saw nothing: $(stub_calls openssl)"
}

@test "jit prints the encoded configuration alone on stdout, from the organisation's endpoint" {
  app jit runner-1
  [ "$status" -eq 0 ] || fail "failed: $output $stderr"
  [ "$output" = "ENCODED==" ] || fail "stdout was: $output"
  contains "$(stub_calls curl)" "/app/installations/7/access_tokens" || fail "no token call"
  contains "$(stub_calls curl)" "https://api.github.com/orgs/example/actions/runners/generate-jitconfig" || fail "no jitconfig call"
  contains "$(stub_calls security)" "find-generic-password -s macos-runner-github-app -a 4242 -w" || fail "wrong keychain item: $(stub_calls security)"
}

@test "a repository URL takes the repository's endpoint" {
  write_config https://github.com/example/app ""
  app jit runner-1
  [ "$status" -eq 0 ] || fail "failed: $output $stderr"
  contains "$(stub_calls curl)" "/repos/example/app/actions/runners/generate-jitconfig" || fail "wrong endpoint: $(stub_calls curl)"
}

@test "the JWT is RS256 with iss the App identifier, a 9 minute window, and verifies" {
  app jit runner-1
  [ "$status" -eq 0 ] || fail "failed: $output $stderr"
  jwt="$(sed -n 's/.*Bearer \([^"]*\)".*/\1/p' "$BATS_TEST_TMPDIR/curl-stdin.1" | head -1)"
  [ -n "$jwt" ] || fail "no bearer in the first call's configuration: $(cat "$BATS_TEST_TMPDIR/curl-stdin.1")"
  run node -e '
    const [h, p, s] = process.argv[1].split(".");
    const dec = (x) => JSON.parse(Buffer.from(x, "base64url").toString());
    const header = dec(h), payload = dec(p), now = Date.now() / 1000;
    if (header.alg !== "RS256" || header.typ !== "JWT") throw new Error("header " + h);
    if (payload.iss !== "4242") throw new Error("iss");
    if (Math.abs(now - 60 - payload.iat) > 30) throw new Error("iat " + payload.iat);
    if (Math.abs(payload.exp - now - 540) > 30) throw new Error("exp " + payload.exp);
    if (!s) throw new Error("no signature");
  ' "$jwt"
  [ "$status" -eq 0 ] || fail "JWT wrong: $output"
  openssl rsa -in "$BATS_TEST_TMPDIR/key.pem" -pubout -out "$BATS_TEST_TMPDIR/pub.pem" 2> /dev/null
  printf '%s' "${jwt%.*}" > "$BATS_TEST_TMPDIR/signed"
  node -e 'process.stdout.write(Buffer.from(process.argv[1], "base64url"))' "${jwt##*.}" > "$BATS_TEST_TMPDIR/sig"
  run openssl dgst -sha256 -verify "$BATS_TEST_TMPDIR/pub.pem" -signature "$BATS_TEST_TMPDIR/sig" "$BATS_TEST_TMPDIR/signed"
  [ "$status" -eq 0 ] || fail "signature does not verify: $output"
}

@test "no token or JWT appears in curl's arguments; the installation token is sent on stdin" {
  app jit runner-1
  [ "$status" -eq 0 ] || fail "failed: $output $stderr"
  calls="$(stub_calls curl)"
  not_contains "$calls" ghs_installationtoken || fail "token in argv: $calls"
  not_contains "$calls" eyJ || fail "JWT in argv: $calls"
  not_contains "$calls" Bearer || fail "Authorization in argv: $calls"
  contains "$(cat "$BATS_TEST_TMPDIR/curl-stdin.2")" "Bearer ghs_installationtoken" || fail "token not on stdin"
}

@test "labels become a JSON array, with the name, the default group and the work folder" {
  app jit runner-1
  [ "$status" -eq 0 ] || fail "failed: $output $stderr"
  body="$(tail -n 1 "$BATS_TEST_TMPDIR/bodies")"
  [ "$body" = '{"name":"runner-1","runner_group_id":1,"labels":["a","b"],"work_folder":"_work"}' ] || fail "body: $body"
}

@test "a runner group is looked up by name, or taken as given when it is a number" {
  write_config https://github.com/example ios
  app jit runner-1
  [ "$status" -eq 0 ] || fail "failed: $output $stderr"
  contains "$(stub_calls curl)" "GET -H Accept: application/vnd.github+json -H X-GitHub-Api-Version: 2022-11-28 -o" || fail "no lookup: $(stub_calls curl)"
  contains "$(tail -n 1 "$BATS_TEST_TMPDIR/bodies")" '"runner_group_id":12' || fail "wrong group: $(cat "$BATS_TEST_TMPDIR/bodies")"
  write_config https://github.com/example 31
  app jit runner-1
  contains "$(tail -n 1 "$BATS_TEST_TMPDIR/bodies")" '"runner_group_id":31' || fail "number not kept: $(cat "$BATS_TEST_TMPDIR/bodies")"
}

@test "an unknown group, and a group for a repository, die with the fix" {
  write_config https://github.com/example nowhere
  app jit runner-1
  [ "$status" -eq 1 ] && contains "$stderr" "no runner group named 'nowhere' in https://github.com/example" || fail "unknown group: $stderr"
  write_config https://github.com/example/app ios
  app jit runner-1
  [ "$status" -eq 1 ] && contains "$stderr" "a repository's runners have no group; leave it empty" || fail "repository group: $stderr"
}

@test "remove unregisters every runner whose name starts with the prefix, and only those" {
  app remove mini-slot
  [ "$status" -eq 0 ] || fail "failed: $output $stderr"
  [ "$output" = $'unregistered mini-slot1-a\nunregistered mini-slot2-b' ] || fail "stdout: $output"
  calls="$(stub_calls curl)"
  contains "$calls" "-X DELETE" && contains "$calls" "/orgs/example/actions/runners/5" && contains "$calls" "/orgs/example/actions/runners/7" ||
    fail "not deleted: $calls"
  not_contains "$calls" "/runners/6" || fail "another host's runner deleted: $calls"
}

@test "remove reads every page of runners before it deletes, past the first hundred" {
  export LIST_PAGES="$BATS_TEST_TMPDIR/pages"
  mkdir -p "$LIST_PAGES"
  node -e '
    const page = (from, n, named) => JSON.stringify({ runners: Array.from({ length: n }, (_, i) => ({ id: from + i, name: named(from + i) })) });
    const fs = require("fs");
    fs.writeFileSync(process.argv[1] + "/1", page(1, 100, (i) => (i === 3 ? "mini-slot1-a" : "other-" + i)));
    fs.writeFileSync(process.argv[1] + "/2", page(101, 2, (i) => (i === 102 ? "mini-slot2-b" : "other-" + i)));
  ' "$LIST_PAGES"
  app remove mini-slot
  [ "$status" -eq 0 ] || fail "failed: $output $stderr"
  [ "$output" = $'unregistered mini-slot1-a\nunregistered mini-slot2-b' ] || fail "stdout: $output"
  calls="$(stub_calls curl)"
  contains "$calls" "runners?per_page=100&page=2" || fail "second page not read: $calls"
  not_contains "$calls" "page=3" || fail "read past the last page: $calls"
  [ "$(printf '%s\n' "$calls" | grep -n 'page=2' | cut -d: -f1)" -lt "$(printf '%s\n' "$calls" | grep -n 'DELETE' | head -n 1 | cut -d: -f1)" ] ||
    fail "deleted before every page was read: $calls"
}

@test "remove with nothing registered changes nothing, and a list that is not one dies" {
  LIST_BODY='{"runners":[]}' app remove mini-slot
  [ "$status" -eq 0 ] && [ -z "$output" ] || fail "empty list: $status $output $stderr"
  not_contains "$(stub_calls curl)" DELETE || fail "deleted something: $(stub_calls curl)"
  LIST_BODY='{"message":"no"}' app remove mini-slot
  [ "$status" -eq 1 ] && contains "$stderr" "listing the runners failed: the response has no runners list" || fail "bad list: $stderr"
}

@test "a failed unregister dies naming the runner" {
  DELETE_STATUS=403 app remove mini-slot
  [ "$status" -eq 1 ] && contains "$stderr" "unregistering mini-slot1-a failed: HTTP 403" || fail "message: $stderr"
}

@test "the key comes from the platform layer" {
  layer="$BATS_TEST_TMPDIR/layer.sh"
  {
    echo 'platform_github_app_key() { echo "asked for $1" >> "$BATS_TEST_TMPDIR/platform-calls"; cat "$BATS_TEST_TMPDIR/key.pem"; }'
  } > "$layer"
  RUNNER_PLATFORM_LAYER="$layer" app jit runner-1
  [ "$status" -eq 0 ] || fail "failed: $output $stderr"
  [ "$output" = "ENCODED==" ] || fail "stdout was: $output"
  [ "$(cat "$BATS_TEST_TMPDIR/platform-calls")" = "asked for 4242" ] || fail "the platform was not asked for App 4242: $(cat "$BATS_TEST_TMPDIR/platform-calls")"
  [ -z "$(stub_calls security)" ] || fail "the script read the keychain itself: $(stub_calls security)"
}

@test "a configuration of another mode's keys is read, and only the App's keys are required" {
  printf '%s\n' RUNNER_URL=https://github.com/example RUNNER_LABELS=a RUNNER_APP_ID=4242 RUNNER_APP_INSTALLATION_ID=7 RUNNER_NAME=mini RUNNER_COUNT=3 > "$CONFIG"
  app jit runner-1
  [ "$status" -eq 0 ] || fail "failed: $output $stderr"
  printf '%s\n' RUNNER_URL=https://github.com/example RUNNER_LABELS=a RUNNER_APP_ID=4242 > "$CONFIG"
  app jit runner-1
  [ "$status" -eq 1 ] && contains "$stderr" "RUNNER_APP_INSTALLATION_ID" || fail "missing key not named: $stderr"
  printf '%s\n' RUNNER_URL=https://github.com/example RUNNER_LABELS=a RUNNER_APP_ID=x RUNNER_APP_INSTALLATION_ID=7 > "$CONFIG"
  app jit runner-1
  [ "$status" -eq 1 ] && contains "$stderr" "RUNNER_APP_ID must be a non-negative integer" || fail "bad number: $stderr"
}

@test "a missing platform layer dies naming the platform" {
  RUNNER_PLATFORM_LAYER="$BATS_TEST_TMPDIR/none.sh" app jit runner-1
  [ "$status" -eq 1 ] && contains "$stderr" "no platform layer" || fail "message: $stderr"
}

@test "a missing or empty keychain item dies naming the add-generic-password command" {
  stub_cmd security 'exit 44'
  app jit runner-1
  [ "$status" -eq 1 ] && contains "$stderr" "security add-generic-password -U -s macos-runner-github-app -a \"4242\"" || fail "missing: $stderr"
  stub_cmd security 'exit 0'
  app jit runner-1
  [ "$status" -eq 1 ] && contains "$stderr" "security add-generic-password" || fail "empty: $stderr"
}

@test "a key that is not base64, or not a PEM, dies naming the signing" {
  stub_cmd security 'printf "%s" "bm90IGEga2V5"'
  app jit runner-1
  [ "$status" -eq 1 ] && contains "$stderr" "not an RSA private key in PEM form" || fail "not a PEM: $stderr"
  stub_cmd openssl 'case "$1" in base64) exit 1 ;; esac'
  app jit runner-1
  [ "$status" -eq 1 ] && contains "$stderr" "is not base64" || fail "not base64: $stderr"
}

@test "a token HTTP 401 dies at once, naming the status and the step" {
  TOKEN_STATUS=401 app jit runner-1
  [ "$status" -eq 1 ] || fail "status $status: $stderr"
  contains "$stderr" "minting the App token failed: HTTP 401" || fail "message: $stderr"
  [ "$(stub_calls curl | wc -l | tr -d ' ')" -eq 1 ] || fail "a 401 was retried: $(stub_calls curl)"
}

@test "a generate-jitconfig HTTP 409 dies naming the status and the step" {
  JIT_STATUS=409 app jit runner-1
  [ "$status" -eq 1 ] && contains "$stderr" "generating the just-in-time configuration failed: HTTP 409" || fail "message: $stderr"
  [ "$(stub_calls curl | wc -l | tr -d ' ')" -eq 2 ] || fail "a 409 was retried: $(stub_calls curl)"
}

@test "a 5xx is retried and the third attempt can succeed" {
  stub_cmd curl - << 'BODY'
out=""
while [ "$#" -gt 0 ]; do case "$1" in -o) out="$2"; shift ;; esac; shift; done
cat > /dev/null
n=$(($(wc -l < "$STUB_CURL_LOG")))
printf '{"token":"t","encoded_jit_config":"E"}' > "$out"
if [ "$n" -le 2 ]; then printf 503; exit 22; fi
printf 201
BODY
  app jit runner-1
  [ "$status" -eq 0 ] || fail "failed: $stderr"
  [ "$(stub_calls curl | wc -l | tr -d ' ')" -eq 4 ] || fail "calls: $(stub_calls curl)"
}

@test "three 5xx answers in a row die naming the status once, after three calls" {
  TOKEN_STATUS=503 app jit runner-1
  [ "$status" -eq 1 ] && contains "$stderr" "minting the App token failed: HTTP 503 after 3 attempts" || fail "message: $stderr"
  [ "$(stub_calls curl | wc -l | tr -d ' ')" -eq 3 ] || fail "calls: $(stub_calls curl)"
}

@test "a network failure retries three times then dies with curl's status" {
  stub_cmd curl 'cat > /dev/null; exit 7'
  app jit runner-1
  [ "$status" -eq 1 ] && contains "$stderr" "minting the App token failed: curl exit status 7" || fail "message: $stderr"
  [ "$(stub_calls curl | wc -l | tr -d ' ')" -eq 3 ] || fail "calls: $(stub_calls curl)"
}

@test "a response without the expected field dies naming the step" {
  TOKEN_BODY='{}' app jit runner-1
  [ "$status" -eq 1 ] && contains "$stderr" "minting the App token failed: the response has no token" || fail "token: $stderr"
  JIT_BODY='{}' app jit runner-1
  [ "$status" -eq 1 ] && contains "$stderr" "the response has no encoded_jit_config" || fail "configuration: $stderr"
}

@test "RUNNER_GITHUB_API overrides the API base" {
  RUNNER_GITHUB_API=http://localhost:9 app jit runner-1
  [ "$status" -eq 0 ] || fail "status $status: $stderr"
  contains "$(stub_calls curl)" "http://localhost:9/app/installations/" || fail "base not used: $(stub_calls curl)"
}

@test "usage errors: no --config, no command, an unknown command or option, an empty name, --config without a file" {
  run bash "$SCRIPT" jit runner-1
  [ "$status" -eq 1 ] && contains "$output" "no --config" || fail "no config: $output"
  run bash "$SCRIPT" --config "$CONFIG"
  [ "$status" -eq 1 ] && contains "$output" "expected a command and one argument" || fail "no command: $output"
  run bash "$SCRIPT" --config "$CONFIG" mint runner-1
  [ "$status" -eq 1 ] && contains "$output" "unknown command 'mint'" || fail "unknown command: $output"
  run bash "$SCRIPT" --bogus jit runner-1
  [ "$status" -eq 1 ] && contains "$output" "unknown option --bogus" || fail "unknown option: $output"
  run bash "$SCRIPT" --config "$CONFIG" jit ""
  [ "$status" -eq 1 ] && contains "$output" "an empty name" || fail "empty name: $output"
  run bash "$SCRIPT" jit runner-1 --config
  [ "$status" -eq 1 ] && contains "$output" "--config needs a file" || fail "config without file: $output"
}
