#!/usr/bin/env bats
# Every assertion ends in `|| fail "..."` - see test_helper.bash.
#
# No shell script pipes into `head`. Every script runs under
# `set -euo pipefail`, and head exits as soon as it has its lines: a stage
# before it that is still writing then dies of SIGPIPE, and pipefail reports
# the whole pipeline as failed with 141. Below a pipe's buffer (64 KiB) the
# writer usually finishes first, so the failure is rare and random; past it,
# it is certain. It failed CI on #227.
#
# The first lines are taken with a reader that reads to the end: `sed -n 1p`
# for the first line, `sed -n 1,3p` for the first three. Nothing upstream is
# then left writing into a closed pipe, and the pipeline stays as it was.
#
# Comment lines are left out: several say what was replaced, and why.
load test_helper

# The awk program that names each pipe into head, on one line or continued
# onto the next: FILE:LINE: TEXT.
PIPED_HEAD='
  /^[[:space:]]*#/ { prev = ""; next }
  /\|[[:space:]]*head([[:space:]]|$)/ ||
    (prev ~ /\|[[:space:]]*(\\)?$/ && /^[[:space:]]*head([[:space:]]|$)/) {
    print FILENAME ":" FNR ": " $0
  }
  { prev = $0 }
'

piped_heads() {
  cd "$REPO_ROOT" || return 1
  local listed file
  # `git ls-files`, not a directory walk: tracked files are exactly this
  # repository, whatever else a smoke run left in the workspace.
  listed="$(git ls-files -- 'scripts/*.sh' 'plugins/*.sh' 'packages/*.sh')" || return 1
  while IFS= read -r file; do
    [ -n "$file" ] || continue
    awk "$PIPED_HEAD" "$file"
  done <<<"$listed"
}

@test "no shell script under scripts/, plugins/ or packages/ pipes into head" {
  hits="$(piped_heads)"
  [ -z "$hits" ] || fail "under pipefail a pipe into head can fail with SIGPIPE (141); take the first line with | sed -n 1p, the first three with | sed -n 1,3p:
$hits"
}

@test "the search catches a pipe into head, on one line or the next, and lets the rest through" {
  local bad
  for bad in 'x="$(printf "%s\n" "$y" | head -1)"' 'find . | sort | head -n 1' 'cmd |head' \
    $'sed -n p file |\n  head -1' $'sed -n p file \\\n  | head -1'; do
    printf '%s\n' "$bad" > "$BATS_TEST_TMPDIR/bad.sh"
    [ -n "$(awk "$PIPED_HEAD" "$BATS_TEST_TMPDIR/bad.sh")" ] || fail "a pipe into head was not matched: $bad"
  done
  printf '%s\n' '# not `| head -1`: it can SIGPIPE' 'head -n 3 "$file"' 'x="${y%%$'"'"'\n'"'"'*}"' \
    'tail -1 file | cut -d: -f1' 'echo header' > "$BATS_TEST_TMPDIR/good.sh"
  [ -z "$(awk "$PIPED_HEAD" "$BATS_TEST_TMPDIR/good.sh")" ] || fail "a line without a pipe into head was matched: $(awk "$PIPED_HEAD" "$BATS_TEST_TMPDIR/good.sh")"
}
