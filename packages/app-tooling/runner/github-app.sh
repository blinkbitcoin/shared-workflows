#!/usr/bin/env bash
# Talk to GitHub as the runner's GitHub App: sign a JWT with the App's private
# key, trade it for an installation token, and with that token either mint a
# just-in-time runner configuration or unregister the runners of this host.
#
#   github-app.sh --config FILE jit NAME      print the encoded just-in-time configuration of runner NAME
#   github-app.sh --config FILE remove PREFIX unregister every runner whose name starts with PREFIX
#
# The key comes from the platform layer (platform/<platform>.sh, picked from
# uname -s; RUNNER_PLATFORM_LAYER names another file, for the tests):
# platform_github_app_key APP_ID prints its PEM. On macOS it is the login
# keychain's. It is never written to a file: it reaches openssl through a
# pipe. The file named by --config is any mode's runner configuration; only
# RUNNER_URL, RUNNER_LABELS, RUNNER_GROUP, RUNNER_APP_ID and
# RUNNER_APP_INSTALLATION_ID are read, and the rest is left to its mode. The token
# reaches curl through its --config on stdin, never through its arguments.
# RUNNER_GITHUB_API overrides https://api.github.com (GitHub Enterprise Server).
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=scripts/lib/common.sh
source "$here/../lib/common.sh"
# shellcheck source=scripts/runner/lib.sh
source "$here/lib.sh"

usage="usage: github-app.sh --config FILE jit NAME | github-app.sh --config FILE remove PREFIX"
config=""
positionals=()
while [ "$#" -gt 0 ]; do
  case "$1" in
    --config)
      [ "$#" -ge 2 ] || die "--config needs a file - $usage"
      config="$2"
      shift 2
      ;;
    -*) die "unknown option $1 - $usage" ;;
    *)
      positionals+=("$1")
      shift
      ;;
  esac
done
[ -n "$config" ] || die "no --config - $usage"
[ "${#positionals[@]}" -eq 2 ] || die "expected a command and one argument - $usage"
command="${positionals[0]}"
argument="${positionals[1]}"
case "$command" in jit | remove) ;; *) die "unknown command '$command' - $usage" ;; esac
[ -n "$argument" ] || die "an empty name - $usage"

[ -f "$config" ] || die "cannot read $config (missing or not a regular file)"
for key in RUNNER_URL RUNNER_LABELS RUNNER_APP_ID RUNNER_APP_INSTALLATION_ID; do
  value="$(runner_env_get "$config" "$key")"
  export "$key=$value"
done
RUNNER_GROUP="$(runner_env_get "$config" RUNNER_GROUP)"
require_env RUNNER_URL RUNNER_LABELS RUNNER_APP_ID RUNNER_APP_INSTALLATION_ID
require_uint RUNNER_APP_ID RUNNER_APP_INSTALLATION_ID

if [ -z "${RUNNER_PLATFORM_LAYER:-}" ]; then
  system="$(uname -s)" || die "could not read the operating system (uname -s)"
  case "$system" in
    Darwin) RUNNER_PLATFORM_LAYER="$here/platform/macos.sh" ;;
    Linux) RUNNER_PLATFORM_LAYER="$here/platform/linux.sh" ;;
    *) die "this machine runs $system; the runners are set up on macOS (Darwin) and Linux only" ;;
  esac
fi
[ -f "$RUNNER_PLATFORM_LAYER" ] ||
  die "no platform layer ($RUNNER_PLATFORM_LAYER): these runner files cannot read the GitHub App key on this machine; ship a version that can"
# shellcheck source=scripts/runner/platform/macos.sh
source "$RUNNER_PLATFORM_LAYER"

api="${RUNNER_GITHUB_API:-https://api.github.com}"
runners_api="$api/$(runner_github_api "$RUNNER_URL")/actions"

work="$(mktemp -d)"
# shellcheck disable=SC2016 # at_exit runs it later, as a trap would
at_exit 'rm -rf "$work"'
chmod 700 "$work"

base64url() { openssl base64 -A | tr '+/' '-_' | tr -d '='; }

pem="$(platform_github_app_key "$RUNNER_APP_ID")" || exit 1
[ -n "$pem" ] || die "no GitHub App key for App $RUNNER_APP_ID"

now="$(date +%s)"
header="$(printf '{"alg":"RS256","typ":"JWT"}' | base64url)"
payload="$(printf '{"iat":%s,"exp":%s,"iss":"%s"}' "$((now - 60))" "$((now + 540))" "$RUNNER_APP_ID" | base64url)"
printf '%s.%s' "$header" "$payload" > "$work/unsigned"
printf '%s\n' "$pem" | openssl dgst -sha256 -sign /dev/stdin -out "$work/signature" "$work/unsigned" 2> /dev/null ||
  die "signing the App JWT failed: the GitHub App key is not an RSA private key in PEM form"
pem=""
jwt="$(cat "$work/unsigned").$(base64url < "$work/signature")"

# api_once METHOD URL BEARER [BODY_FILE] - one request; the status goes to
# $work/status and the body to $work/response. A 4xx is an answer, not a
# reason to retry: it returns 0 and the caller reads the status.
# shellcheck disable=SC2329 # called by name, through a helper that runs its argument
api_once() {
  local method="$1" url="$2" bearer="$3" body_file="${4:-}" code=0 http
  local data=()
  [ -z "$body_file" ] || data=(-H 'Content-Type: application/json' --data "@$body_file")
  : > "$work/status"
  printf 'header = "Authorization: Bearer %s"\n' "$bearer" |
    curl --fail-with-body -sS --max-time 30 --config - \
      -X "$method" -H 'Accept: application/vnd.github+json' -H 'X-GitHub-Api-Version: 2022-11-28' \
      "${data[@]+"${data[@]}"}" -o "$work/response" -w '%{http_code}' "$url" > "$work/status" 2> "$work/curl-error" || code=$?
  http="$(cat "$work/status")"
  [ "$code" -eq 0 ] && return 0
  [ "$code" -eq 22 ] && [ "${http:-0}" -lt 500 ] && return 0
  [ "$code" -ne 22 ] && : > "$work/status"
  return "$code"
}

# call STEP METHOD URL BEARER BODY_FILE - api_once with three attempts; dies
# naming STEP unless the answer is a 2xx. The body stays in $work/response.
call() {
  local step="$1" status=0 http
  shift
  retry_command 3 10 -- api_once "$@" || status=$?
  http="$(cat "$work/status")"
  if [ "$status" -ne 0 ]; then
    [ -z "$http" ] || die "$step failed: HTTP $http after 3 attempts: $(head -c 300 "$work/response" 2> /dev/null)"
    die "$step failed: curl exit status $status ($(head -c 300 "$work/curl-error" 2> /dev/null))"
  fi
  case "$http" in
    2??) ;;
    *) die "$step failed: HTTP $http: $(head -c 300 "$work/response")" ;;
  esac
}

# field JAVASCRIPT - evaluate JAVASCRIPT over the last response, bound to `r`,
# and print what it returns. Exits 1 when it returns nothing, 3 when the
# response is not JSON of the shape JAVASCRIPT reads.
field() {
  RESPONSE="$work/response" node -e '
    let v;
    try {
      const r = JSON.parse(require("fs").readFileSync(process.env.RESPONSE, "utf8"));
      v = eval(process.argv[1]);
    } catch {
      process.exit(3);
    }
    if (v === undefined || v === null || v === "") process.exit(1);
    process.stdout.write(String(v));
  ' "$1"
}

printf '{}' > "$work/empty.json"
call "minting the App token" POST "$api/app/installations/$RUNNER_APP_INSTALLATION_ID/access_tokens" "$jwt" "$work/empty.json"
token="$(field 'r.token')" || die "minting the App token failed: the response has no token"

if [ "$command" = remove ]; then
  # Every page first, then the deletes: deleting while paging would move
  # runners from a later page onto one already read.
  ids="" page=1
  while :; do
    call "listing the runners" GET "$runners_api/runners?per_page=100&page=$page" "$token"
    listed=0
    found="$(PREFIX="$argument" field 'r.runners.filter((x) => x.name.startsWith(process.env.PREFIX)).map((x) => x.id + " " + x.name).join("\n")')" || listed=$?
    [ "$listed" -le 1 ] || die "listing the runners failed: the response has no runners list: $(head -c 300 "$work/response")"
    ids="${ids:+$ids$'\n'}$found"
    count="$(field 'r.runners.length')"
    [ "$count" -ge 100 ] || break
    page=$((page + 1))
  done
  while IFS=' ' read -r id name; do
    [ -n "$id" ] || continue
    call "unregistering $name" DELETE "$runners_api/runners/$id" "$token"
    printf 'unregistered %s\n' "$name"
  done <<< "$ids"
  exit 0
fi

group_id=1
case "$RUNNER_GROUP" in
  '') ;;
  *[!0-9]*)
    case "$runners_api" in
      */repos/*) die "RUNNER_GROUP '$RUNNER_GROUP' is set, but a repository's runners have no group; leave it empty" ;;
    esac
    call "listing the runner groups" GET "$runners_api/runner-groups?per_page=100" "$token"
    group_id="$(GROUP="$RUNNER_GROUP" field 'r.runner_groups.find((g) => g.name === process.env.GROUP)?.id')" ||
      die "no runner group named '$RUNNER_GROUP' in $RUNNER_URL; create it, or leave RUNNER_GROUP empty for the default group"
    ;;
  *) group_id="$RUNNER_GROUP" ;;
esac

NAME="$argument" LABELS="$RUNNER_LABELS" GROUP="$group_id" node -e '
  const labels = process.env.LABELS.split(",").map((l) => l.trim()).filter(Boolean);
  process.stdout.write(JSON.stringify({
    name: process.env.NAME,
    runner_group_id: Number(process.env.GROUP),
    labels,
    work_folder: "_work",
  }));
' > "$work/jit.json"
call "generating the just-in-time configuration" POST "$runners_api/runners/generate-jitconfig" "$token" "$work/jit.json"
field 'r.encoded_jit_config' || die "generating the just-in-time configuration failed: the response has no encoded_jit_config"
printf '\n'
exit
