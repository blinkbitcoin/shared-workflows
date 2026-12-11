#!/usr/bin/env bash
# test-group.sh GROUP - the bats files of one group of the suite, one per line,
# so self-unit.yml's Tests matrix runs it as three jobs side by side
# (`make test-unit` with TEST_UNIT_GROUP set). Unset, make runs every file.
#
#   native-release  the tests of scripts/e2e, setup, native, release, ota and web
#   ci-security     the tests of scripts/ci, security, checks and hooks
#   repository      every other area: the tests of scripts/lib, self, integration
#                   and runner, and every file named after no script: workflow
#                   shape, the contract, the docs, the guards, the store-release
#                   plugin. A new area under scripts/ falls here too.
#
# A file's group is the area of the script it is named after, by the names
# script-coverage.bats requires of a script's own test: test/x.bats,
# test/<area>-x.bats, or the script's path under scripts/ joined with dashes.
# When the plain name matches scripts in several areas (scripts/release/
# build-env.sh and scripts/lib/build-env.sh both give build-env.bats), the area
# whose script path the file names decides. There is no list of files to keep:
# every file lands in exactly one group, a new one included.
set -euo pipefail
source "$(dirname "$0")/../lib/common.sh"

group="${1:?usage: test-group.sh native-release|ci-security|repository}"
case "$group" in
  native-release | ci-security | repository) ;;
  *) die "test-group: no group '$group'; the groups are native-release, ci-security and repository" ;;
esac
root="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$root"

# Read from disk, as `bats test/` and `make check-ci` do, so a file not yet
# committed is grouped too.
scripts="$(find scripts -name '*.sh' | env LC_ALL=C sort)"
files="$(find test -maxdepth 1 -name '*.bats' | env LC_ALL=C sort)"
[ -n "$files" ] || die "test-group: no test/*.bats under $root"

# One pass. The scripts first: every name a script's own test file may take,
# with its area. Then each test file: no owner is the repository's, one area
# is that area, several are settled by the script path the file names.
awk -v want="$group" '
  function group_of(area) {
    if (area ~ /^(e2e|setup|native|release|ota|web)$/) return "native-release"
    if (area ~ /^(ci|security|checks|hooks)$/) return "ci-security"
    return "repository"
  }
  function own(test, area, script) {
    if (!((test, script) in seen)) { seen[test, script] = 1; count[test]++; owner_area[test, count[test]] = area; owner_script[test, count[test]] = script }
  }
  FNR == NR {
    n = split($0, part, "/"); area = part[2]; name = part[n]; sub(/\.sh$/, "", name)
    path = $0; sub(/^scripts\//, "", path); sub(/\.sh$/, "", path); gsub("/", "-", path)
    own(name ".bats", area, $0); own(area "-" name ".bats", area, $0); own(path ".bats", area, $0)
    next
  }
  {
    file = $0; base = file; sub(/.*\//, "", base)
    area = "repository"; distinct = ""
    for (i = 1; i <= count[base]; i++) if (index(" " distinct " ", " " owner_area[base, i] " ") == 0) distinct = distinct " " owner_area[base, i]
    if (split(distinct, areas, " ") == 1) area = areas[1]
    else if (count[base] > 1) {
      text = ""; while ((getline line < file) > 0) text = text line "\n"; close(file)
      area = ""
      for (i = 1; i <= count[base] && area == ""; i++) if (index(text, owner_script[base, i])) area = owner_area[base, i]
      if (area == "") {
        printf "::error::test-group: %s is named after scripts in several areas (%s) and names none of their paths; name the script it runs\n", file, substr(distinct, 2) > "/dev/stderr"
        exit 1
      }
    }
    if (group_of(area) == want) print file
  }
' <(printf '%s\n' "$scripts") <(printf '%s\n' "$files")
