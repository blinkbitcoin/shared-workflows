#!/usr/bin/env bash
# Shared helpers for every script in this repo. Source it; do not execute.
# shellcheck shell=bash
log() { printf '%s\n' "$*" >&2; }
die() { printf '::error::%s\n' "$*" >&2; exit 1; }
# at-exit:start (plugins/store-release/lib/at-exit.sh holds the same lines)
# at_exit COMMAND - run COMMAND when the script exits, and exit with the
# script's own status. Every script uses it in place of `trap COMMAND EXIT`
# (test/exit-trap.bats). macOS's /bin/bash 3.2 runs an EXIT trap after an
# unset variable (set -u) or a ${name:?} has stopped the script with $? set
# to 0, and the script then exits 0: a script that crashed reported success.
# So on bash 3.2 at_exit notes every `exit`, and a status of 0 with no exit
# behind it is taken as that crash; this is why a script that calls at_exit
# ends with `exit`. COMMAND sees the status as $? and as at_exit_status, runs
# without errexit, so a failing cleanup changes nothing, and an `exit` in it
# decides the status itself.
at_exit() {
  at_exit_command="$1"
  if at_exit_tracks_exit; then
    at_exit_exited=0
    # Shadows the builtin for this script, to note that it ran.
    # shellcheck disable=SC2329 # called as `exit`
    exit() { at_exit_exited=1; builtin exit "$@"; }
  fi
  trap 'at_exit_run "$?"' EXIT
}
# at_exit_tracks_exit - true where bash loses the status of an error that
# stopped the script (bash 3.2); a test overrides it to run that path anywhere.
at_exit_tracks_exit() { [ "${BASH_VERSINFO[0]}" -lt 4 ]; }
at_exit_run() {
  at_exit_status="$1"
  set +e
  if [ "$at_exit_status" -eq 0 ] && [ "${at_exit_exited:-1}" -eq 0 ]; then
    printf '::error::%s\n' "the script ended without exit, or stopped on an error above that bash $BASH_VERSION reports as success; exiting 1" >&2
    at_exit_status=1
  fi
  at_exit_return "$at_exit_status"
  eval "$at_exit_command"
  exit "$at_exit_status"
}
at_exit_return() { return "$1"; }
# at-exit:end
# die_fix WHAT FIX [ANCHOR] - die with the remediation and the contract beside it.
#
# `die` is right for a failure whose fix is obvious from the message, and most
# of the ~140 in this repo are exactly that. This is for the other kind: the
# boundary where the consumer's repository does not provide something this
# family needs. There the reader is often adopting these workflows, may never
# have seen this repo, and "missing command: pnpm" is a true sentence that does
# not help - the fix is a file they have not written yet.
#
# One annotation, not three. A GitHub annotation renders `%0A` as a line break,
# so the whole thing stays attached to the step that failed instead of
# scattering notices elsewhere in the log. `%25` first: the encoding is
# percent-based, so escaping the percent sign after the newlines would eat them.
die_fix() {
  local what="$1" fix="$2" anchor="${3:-}"
  local url="https://github.com/blinkbitcoin/shared-workflows/blob/v0/docs/consumer-guide.md"
  [ -n "$anchor" ] && url="$url#$anchor"
  local body="$what
Fix: $fix
Contract: $url"
  body="${body//\%/%25}"
  body="${body//$'\n'/%0A}"
  printf '::error::%s\n' "$body" >&2
  exit 1
}
# wait_until SECONDS INTERVAL COMMAND [ARGUMENT...] - run COMMAND every INTERVAL
# seconds until it succeeds, for at most SECONDS of real time. Returns 0 on the
# first success and 1 once the deadline has passed (SECONDS 0 means one try).
# Either way it sets wait_until_elapsed to the whole seconds that really went
# by, so the caller's message reports what happened, not what a count assumed.
#
# A `for i in $(seq 1 N); do probe; sleep S; done` loop is bounded by N times
# (S plus the probe's own time), not N*S: metro-wait.sh said 180s and could
# wait 630s, because each 5s curl came on top of each 2s sleep. Reading the
# clock is the only bound that holds whatever the probe costs. The last try
# still runs to its end, so a slow probe can overrun SECONDS by one try at
# most; give the probe a timeout of its own (curl --max-time) to keep that small.
#
# COMMAND runs in this shell, not a subshell, so a probe may `die` on something
# that is never coming back (a server process that exited) and the script stops
# at once; for the same reason the elapsed time is a variable, not output. It
# runs as an `if` condition, where `set -e` does not reach: a probe function
# that must stop on a failing step says so with `|| return 1`.
wait_until() {
  local seconds="${1:-}" interval="${2:-}" started remaining
  case "$seconds" in '' | *[!0-9]*) die "wait_until: SECONDS must be a whole number, got '$seconds'" ;; esac
  case "$interval" in '' | *[!0-9]*) die "wait_until: INTERVAL must be a whole number, got '$interval'" ;; esac
  [ "$interval" -gt 0 ] || die "wait_until: INTERVAL must be at least 1 second"
  shift 2
  [ "$#" -gt 0 ] || die "wait_until: no command to run"
  started=$SECONDS
  while :; do
    if "$@"; then
      wait_until_elapsed=$((SECONDS - started))
      return 0
    fi
    wait_until_elapsed=$((SECONDS - started))
    remaining=$((seconds - wait_until_elapsed))
    [ "$remaining" -gt 0 ] || return 1
    # Never sleep past the deadline: one more try at it, not an interval after.
    if [ "$remaining" -lt "$interval" ]; then sleep "$remaining"; else sleep "$interval"; fi
  done
}
# group NAME / endgroup - fold a phase of the log into a collapsible group, and
# say how long it took.
#
# A release or E2E job runs for hours, and without this nothing recorded where.
# group prints `::group::NAME` and starts the phase's clock; endgroup prints
# `::endgroup::`, then on stderr one line in the format trace-run (in
# @blinkbitcoin/app-tooling) reads back from a job's log:
#
#   trace: NAME 252.3s
#
# and, when GITHUB_STEP_SUMMARY is set, a row of a Timings table in the step's
# summary (the heading and table header written once, and again only when
# something else was written to the summary since the last row). With no
# summary file nothing more is printed, so stdout carries only the two markers.
#
# GitHub does not nest groups, so a group opened while another is open closes
# and times that one first. endgroup with no group open prints its marker and
# nothing else. A script that fails inside a group leaves it open and untimed,
# which is the point: the log ends in the phase that failed.
#
# Both print to stdout, so neither belongs in a function whose output a caller
# captures with $(...): the markers would become part of the value.
#
# The clock is EPOCHREALTIME (bash 5, microseconds; its decimal separator follows
# the locale, so only its digits are kept), else bash's own SECONDS, whole
# seconds, on bash 3.2 (macOS's /bin/bash). Neither forks, and neither needs a
# date on PATH: a test that narrows PATH to a few tools still runs the script.
group() {
  [ -z "${workflows_group_name:-}" ] || endgroup
  printf '::group::%s\n' "$*"
  workflows_group_name="$*"
  workflows_group_clock
  workflows_group_started="$workflows_group_now"
}
endgroup() {
  printf '::endgroup::\n'
  [ -n "${workflows_group_name:-}" ] || return 0
  local name="$workflows_group_name" tenths seconds last
  workflows_group_name=""
  workflows_group_clock
  # Microseconds to tenths of a second, rounded to the nearest.
  tenths=$(( (10#$workflows_group_now - 10#$workflows_group_started + 50000) / 100000 ))
  [ "$tenths" -ge 0 ] || tenths=0
  printf 'trace: %s %d.%ds\n' "$name" "$((tenths / 10))" "$((tenths % 10))" >&2
  [ -n "${GITHUB_STEP_SUMMARY:-}" ] || return 0
  # The heading and table header once, while the table is the last thing in the
  # file. A row written after something else would join that thing's table (or
  # be no table at all), so then the Timings table starts again.
  last="$(tail -n 1 "$GITHUB_STEP_SUMMARY" 2>/dev/null)" || last=""
  if ! [[ "$last" =~ $workflows_timings_row ]]; then
    gh_summary '' '### Timings' '' '| Phase | Time |' '|---|---|'
  fi
  seconds=$(( (tenths + 5) / 10 ))
  gh_summary "| ${name//|/\\|} | $(workflows_human_duration "$seconds") |"
}
# A line of the Timings table endgroup writes: its separator, or a row.
workflows_timings_row='^(\|---\|---\||\| .+ \| ([0-9]+h )?([0-9]+m )?[0-9]+s \|)$'
# Sets workflows_group_now to the time in microseconds, as digits only.
workflows_group_clock() {
  local now="${EPOCHREALTIME:-}"
  if [ -n "$now" ]; then
    workflows_group_now="${now//[!0-9]/}"
  else
    workflows_group_now="${SECONDS}000000"
  fi
}
# workflows_human_duration SECONDS - 42s, 4m 12s, 1h 3m 7s.
workflows_human_duration() {
  local total="$1"
  if [ "$total" -lt 60 ]; then
    printf '%ds\n' "$total"
  elif [ "$total" -lt 3600 ]; then
    printf '%dm %ds\n' "$((total / 60))" "$((total % 60))"
  else
    printf '%dh %dm %ds\n' "$((total / 3600))" "$((total % 3600 / 60))" "$((total % 60))"
  fi
}
# retry_command ATTEMPTS DELAY_SECONDS -- COMMAND [ARGUMENT...] - run COMMAND,
# and run it again after DELAY_SECONDS while it exits non-zero, ATTEMPTS times
# in all. Returns 0 on the first success, else the last attempt's exit status.
#
# For a network step a transient blip would otherwise turn red, and only for
# one that is safe to repeat: a second run must not create a second of
# anything. (Not to be confused with scripts/release/retry.sh, which re-runs
# a release's failed jobs.) Each failed attempt is logged on stderr with its
# number and exit status; the command's own stdout passes through untouched.
#
# WORKFLOWS_RETRY_DELAY_SECONDS, when set, replaces every caller's delay, so a
# test can run the retries without waiting. COMMAND runs as the condition of
# an `||`, where `set -e` does not apply, so a shell function passed as
# COMMAND must return its own failures explicitly.
retry_command() {
  local usage="usage: retry_command ATTEMPTS DELAY_SECONDS -- COMMAND [ARGUMENT...]"
  local attempts="${1:-}" delay="${2:-}"
  case "$attempts" in
    '' | *[!0-9]*) die "retry_command: ATTEMPTS must be a positive integer (got '$attempts') - $usage" ;;
  esac
  [ "$attempts" -ge 1 ] || die "retry_command: ATTEMPTS must be at least 1 (got '$attempts') - $usage"
  case "$delay" in
    '' | *[!0-9]*) die "retry_command: DELAY_SECONDS must be a whole number of seconds (got '$delay') - $usage" ;;
  esac
  [ "${3:-}" = "--" ] || die "retry_command: expected -- before the command - $usage"
  shift 3
  [ "$#" -gt 0 ] || die "retry_command: no command to run - $usage"
  delay="${WORKFLOWS_RETRY_DELAY_SECONDS:-$delay}"
  case "$delay" in
    '' | *[!0-9]*) die "retry_command: WORKFLOWS_RETRY_DELAY_SECONDS must be a whole number of seconds (got '$delay')" ;;
  esac
  local attempt=1 status
  while :; do
    status=0
    "$@" || status=$?
    [ "$status" -ne 0 ] || return 0
    if [ "$attempt" -ge "$attempts" ]; then
      log "attempt $attempt of $attempts failed with exit status $status: $1 - giving up"
      return "$status"
    fi
    log "attempt $attempt of $attempts failed with exit status $status: $1 - retrying in ${delay}s"
    sleep "$delay"
    attempt=$((attempt + 1))
  done
}
gh_output() { if [ -n "${GITHUB_OUTPUT:-}" ]; then printf '%s=%s\n' "$1" "$2" >> "$GITHUB_OUTPUT"; else printf '%s=%s\n' "$1" "$2"; fi; }
# gh_env_multiline KEY VALUE - append KEY to $GITHUB_ENV in the heredoc
# delimiter form, the only form that is safe for a value the caller controls.
#
# `$GITHUB_ENV` is line-based: `KEY=<value with a newline in it>` writes a
# *second* line, and the runner reads that line as another variable, set for
# every later step in the job. A value like `a\nPATH=/evil` therefore replaces
# PATH in a job that also holds signing credentials. The heredoc form has no
# such reading: everything between the two delimiter lines is the value.
#
# The delimiter carries $RANDOM so it cannot be predicted from the outside, and
# a value that contains it anyway is fatal rather than silently truncated.
gh_env_multiline() {
  local key="$1" value="$2"
  new_heredoc_delimiter "$key" "$value" GITHUB_ENV
  if [ -n "${GITHUB_ENV:-}" ]; then
    { printf '%s<<%s\n' "$key" "$heredoc_delimiter"; printf '%s\n' "$value"; printf '%s\n' "$heredoc_delimiter"; } >> "$GITHUB_ENV"
  fi
  export "$key=$value"
}
# gh_output_multiline KEY VALUE - gh_output for a value that may span lines:
# the same heredoc delimiter form, into $GITHUB_OUTPUT when it is set and onto
# stdout when it is not, as gh_output does. `$GITHUB_OUTPUT` is line-based
# exactly like `$GITHUB_ENV`, so a bare `KEY=value` would cut the value at its
# first newline and read the rest as more outputs.
gh_output_multiline() {
  local key="$1" value="$2"
  new_heredoc_delimiter "$key" "$value" GITHUB_OUTPUT
  if [ -n "${GITHUB_OUTPUT:-}" ]; then
    { printf '%s<<%s\n' "$key" "$heredoc_delimiter"; printf '%s\n' "$value"; printf '%s\n' "$heredoc_delimiter"; } >> "$GITHUB_OUTPUT"
  else
    printf '%s<<%s\n%s\n%s\n' "$key" "$heredoc_delimiter" "$value" "$heredoc_delimiter"
  fi
}
# new_heredoc_delimiter KEY VALUE CHANNEL - set heredoc_delimiter to a fresh
# delimiter for KEY, and die when VALUE already contains it. Sets a variable
# rather than printing one: a command substitution is a subshell, and bash
# re-seeds $RANDOM there, which is the one thing a test needs to hold still.
new_heredoc_delimiter() {
  heredoc_delimiter="__workflows_eof_${RANDOM}${RANDOM}"
  case "$2" in
    *"$heredoc_delimiter"*) die "value for $1 contains the generated heredoc delimiter - refusing to write it to \$$3" ;;
  esac
}
# warn MESSAGE... - a ::warning:: annotation on stderr, the warning twin of die; returns 0.
warn() { printf '::warning::%s\n' "$*" >&2; }
# gh_summary LINE... | gh_summary - - append Markdown to the job summary: each
# argument as a line, or stdin as it is for `-`. Without $GITHUB_STEP_SUMMARY
# (a laptop) it goes to stdout, as gh_output does.
gh_summary() {
  if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then gh_summary_text "$@" >> "$GITHUB_STEP_SUMMARY"; else gh_summary_text "$@"; fi
}
gh_summary_text() { if [ "$#" -eq 0 ] || [ "$*" = - ]; then cat; else printf '%s\n' "$@"; fi; }
# sha256_file FILE - the lowercase hex SHA-256 of FILE, from shasum (macOS) or
# sha256sum (Linux). Read the file on stdin, so no name escaping reaches the output.
sha256_file() {
  local file="${1:-}" sum
  [ -n "$file" ] || die "sha256_file: no file given"
  { [ -f "$file" ] && [ -r "$file" ]; } || die "sha256_file: cannot read $file (missing, not a regular file, or unreadable)"
  if command -v shasum >/dev/null 2>&1; then
    sum="$(shasum -a 256 < "$file")" || die "sha256_file: shasum failed on $file"
  elif command -v sha256sum >/dev/null 2>&1; then
    sum="$(sha256sum < "$file")" || die "sha256_file: sha256sum failed on $file"
  else
    die "sha256_file: neither shasum nor sha256sum is on PATH"
  fi
  sum="${sum%% *}"
  [[ "$sum" =~ ^[0-9a-f]{64}$ ]] || die "sha256_file: no SHA-256 for $file (the hashing tool printed '$sum')"
  printf '%s\n' "$sum"
}
# sha256_text TEXT - the lowercase hex SHA-256 of TEXT as given, no newline
# added, from the same tools as sha256_file.
sha256_text() {
  local sum
  [ "$#" -eq 1 ] || die "sha256_text: give one text (got $# arguments)"
  if command -v shasum >/dev/null 2>&1; then
    sum="$(printf '%s' "$1" | shasum -a 256)" || die "sha256_text: shasum failed"
  elif command -v sha256sum >/dev/null 2>&1; then
    sum="$(printf '%s' "$1" | sha256sum)" || die "sha256_text: sha256sum failed"
  else
    die "sha256_text: neither shasum nor sha256sum is on PATH"
  fi
  sum="${sum%% *}"
  [[ "$sum" =~ ^[0-9a-f]{64}$ ]] || die "sha256_text: no SHA-256 (the hashing tool printed '$sum')"
  printf '%s\n' "$sum"
}
# gh_env KEY VALUE - publish KEY for every later step in the job. A value that
# would break the line-based form is routed through gh_env_multiline, so no
# caller has to know whether its value can contain a newline.
gh_env() {
  case "$2" in
    *$'\n'* | *$'\r'*) gh_env_multiline "$1" "$2"; return ;;
  esac
  if [ -n "${GITHUB_ENV:-}" ]; then printf '%s=%s\n' "$1" "$2" >> "$GITHUB_ENV"; fi
  export "$1=$2"
}
# gh_env_once KEY VALUE - like gh_env, but only appends to $GITHUB_ENV when no
# "KEY=" line already exists there. File-based, so it dedupes across the many
# separate steps (each its own process) that may source the same env-setup
# library within one job, not just within one process.
gh_env_once() {
  if [ -n "${GITHUB_ENV:-}" ]; then
    # Both forms count as "already there": gh_env may have written either.
    grep -q -e "^$1=" -e "^$1<<" "$GITHUB_ENV" 2>/dev/null || gh_env "$1" "$2"
  fi
  export "$1=$2"
}
# consumer_root is canonical (pwd -P) on purpose: cache `path:` matching and tar operations need stable absolute paths.
consumer_root() {
  local base="${GITHUB_WORKSPACE:-$PWD}" wd="${WORKING_DIRECTORY:-.}"
  [ -d "$base/$wd" ] || die_fix "working-directory '$wd' is not a directory under $base" \
    "Set working-directory to the path of the app below the repository root (default '.'), or check the checkout step ran first."
  cd "$base/$wd" && pwd -P
}
# package_json_has SECTIONS NAME [DIRECTORY] - whether the package.json in
# DIRECTORY (default: the current one) names NAME under one of the
# comma-separated top-level SECTIONS (`scripts`, `dependencies,devDependencies`).
#
#   returns 0  it does, with a non-empty value
#   returns 1  it does not: no such entry, no such section, or no package.json
#              at all - a directory without one ships no scripts and depends on
#              nothing, which is what every caller already did with it
#   dies       package.json is there but cannot be read, is not valid JSON, or
#              is not a JSON object; the annotation names the file and the error
#
# The third outcome is the point. The probe this replaces was
# `require('./package.json')` with its stderr discarded, so a package.json that
# did not parse read as "no such script", and the gate behind it was skipped or
# swapped for a fallback instead of failing. `die` exits the calling shell, so
# call this directly (`if package_json_has ...; then`), never inside `( )` or
# `$( )`, where the die would only end the subshell and read as a 1.
#
# NAME and SECTIONS reach node through the environment, never the source text.
package_json_has() {
  local sections="$1" name="$2" directory="${3:-$PWD}" message status=0
  # shellcheck disable=SC2016 # the single quotes hold JavaScript, not shell
  message="$(PACKAGE_JSON_FILE="$directory/package.json" PACKAGE_JSON_SECTIONS="$sections" PACKAGE_JSON_NAME="$name" node -e '
    const fs = require("fs");
    const file = process.env.PACKAGE_JSON_FILE;
    const fail = (why) => { process.stdout.write(`${file} ${why}`.replace(/\s*\n\s*/g, " ")); process.exit(2); };
    let text;
    try { text = fs.readFileSync(file, "utf8"); } catch (error) {
      if (error.code === "ENOENT") process.exit(1);
      fail(`could not be read: ${error.message}`);
    }
    let pkg;
    try { pkg = JSON.parse(text); } catch (error) { fail(`is not valid JSON: ${error.message}`); }
    if (pkg === null || typeof pkg !== "object" || Array.isArray(pkg)) fail("is not a JSON object");
    const name = process.env.PACKAGE_JSON_NAME;
    const found = process.env.PACKAGE_JSON_SECTIONS.split(",").some((key) => {
      const section = Object.hasOwn(pkg, key) ? pkg[key] : undefined;
      return section !== null && typeof section === "object" && Object.hasOwn(section, name) && Boolean(section[name]);
    });
    process.exit(found ? 0 : 1);')" || status=$?
  case "$status" in
    0) return 0 ;;
    1) return 1 ;;
    2) die "$message - fix it: without a readable package.json there is no telling whether it names \"$name\" under $sections" ;;
    *) die "package_json_has: node exited $status reading $directory/package.json${message:+: $message}" ;;
  esac
}
require_cmd() { local c; for c in "$@"; do command -v "$c" >/dev/null 2>&1 || die "missing command: $c"; done; }
# version_at_least HAVE WANT
#
# Whether the dotted version HAVE is WANT or newer, compared part by part as
# numbers (27.10 is newer than 27.2) and a missing part counted as 0 (27 is
# 27.0). Status 2, never a guess, when either is not dotted digits.
version_at_least() {
  local have want part i
  for part in "$1" "$2"; do
    case "$part" in '' | .* | *. | *..* | *[!0-9.]*) return 2 ;; *) ;; esac
  done
  IFS=. read -ra have <<<"$1"
  IFS=. read -ra want <<<"$2"
  for i in 0 1 2 3 4 5; do
    [ "$((10#${have[i]:-0}))" -gt "$((10#${want[i]:-0}))" ] && return 0
    [ "$((10#${have[i]:-0}))" -lt "$((10#${want[i]:-0}))" ] && return 1
  done
  return 0
}
# gh_ref_exists REF
#
# Whether the git ref REF (`tags/v1.2.3`, `heads/main`) exists in $GH_REPO.
# True when GitHub returns it, with the commit it points at left in
# $gh_ref_sha; false only when GitHub answers 404. Every other failure - bad
# credentials, a missing scope, a rate limit, a 5xx, no network - is fatal:
# "we could not ask" must never be read as "it is not there", which once made a
# release step pass --target for a tag that already existed.
#
# `gh api` exits 1 for every HTTP error alike and prints the error body on
# stdout even under --jq, so the answer is read from its stderr, where it ends
# each one with "(HTTP <status>)". A 404 also covers a repository the token
# cannot see at all; GitHub gives no other answer for that, and the write the
# caller makes next fails on its own.
#
# Call it as a condition (`if gh_ref_exists "tags/$tag"`), never through
# $(...): the die below must end the script, not a subshell.
gh_ref_exists() {
  local ref="$1" err_file err rc=0
  require_env GH_REPO:owner/name
  gh_ref_sha=""
  err_file="$(mktemp)" || die "could not create a temporary file to look up ref $ref"
  gh_ref_sha="$(gh api "repos/$GH_REPO/git/ref/$ref" --jq '.object.sha' 2>"$err_file")" || rc=$?
  err="$(cat "$err_file")"
  rm -f "$err_file"
  if [ "$rc" -eq 0 ]; then
    [ -n "$gh_ref_sha" ] || die "GitHub returned ref $ref of $GH_REPO without the commit it points at - refusing to guess"
    return 0
  fi
  gh_ref_sha=""
  case "$err" in
    *'(HTTP 404)'*) return 1 ;;
  esac
  err="${err//$'\n'/ }"
  [ -n "$err" ] || err="gh api exited $rc with no message"
  die "could not check whether ref $ref exists in $GH_REPO: $err - refusing to guess. Check that GH_TOKEN is set and may read the repository's contents; if GitHub was rate limiting or unavailable, re-run the job."
}

# --- Required environment variables -----------------------------------------
# require_env NAME[:HINT]...  - die naming every NAME that is unset or empty, in
# one ::error:: annotation, each followed by its HINT (where the value comes
# from) when one is given: `require_env GH_REPO:owner/name TAG`.
# require_uint NAME[:HINT]... - die naming every NAME whose value is not a
# non-negative integer (unset and empty included), with the value it had.
# They replace a bare `:?` expansion, which exits with bash's own "parameter null
# or not set" line: no annotation on the run, and no word on the fix. A name is
# read through `${!name:-}`, which bash 3.2 (macOS /bin/bash) has and `set -u`
# accepts, after checking it is an identifier, so a typo cannot be evaluated.
require_env_name() {
  [[ "$1" =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]] || die "require_env: '$1' is not a variable name"
}
require_env_label() {
  local spec="$1" name="${1%%:*}"
  if [ "$spec" = "$name" ]; then
    printf '%s' "$name"
  else
    printf '%s (%s)' "$name" "${spec#*:}"
  fi
}
require_env() {
  local spec name missing="" count=0
  for spec in "$@"; do
    name="${spec%%:*}"
    require_env_name "$name"
    [ -n "${!name:-}" ] && continue
    missing="${missing:+$missing, }$(require_env_label "$spec")"
    count=$((count + 1))
  done
  [ "$count" -eq 0 ] && return 0
  [ "$count" -eq 1 ] && die "missing required environment variable: $missing"
  die "missing required environment variables: $missing"
}
require_uint() {
  local spec name value bad=""
  for spec in "$@"; do
    name="${spec%%:*}"
    require_env_name "$name"
    value="${!name:-}"
    case "$value" in
      '') bad="${bad:+$bad; }$(require_env_label "$spec") must be a non-negative integer (got nothing: unset or empty)" ;;
      *[!0-9]*) bad="${bad:+$bad; }$(require_env_label "$spec") must be a non-negative integer (got '$value')" ;;
      *) ;;
    esac
  done
  [ -z "$bad" ] || die "$bad"
}
# --- end of required environment variables ----------------------------------
