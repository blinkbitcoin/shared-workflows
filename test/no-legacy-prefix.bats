#!/usr/bin/env bats
# Every assertion ends in `|| fail "..."` - see test_helper.bash.
#
# The family's variables were prefixed `RNW_`, the initials of this repo's name,
# and the checkout directory was `.rnw/`. A reader meeting `RNW_MAESTRO_FLOWS`
# or `$RNW` in their own app repo had no way to recover the expansion: it
# appeared nowhere near the point of use. They are `WORKFLOWS_` and `.workflows/`
# now.
#
# That rename touched ~1300 occurrences across ~135 files, which is more than
# review catches, and a half-finished rename is worse to read than either name
# alone. It is also the specific way this change fails quietly: a test matching
# `.with.path == ".rnw"` stops matching anything and goes green rather than red -
# test/workflow-shape.bats had two such cases, and one yq pattern matching
# `rnw/.github/actions/setup` was already stale before this file existed.
#
# So the absence of the old prefix is asserted rather than assumed.
load test_helper

# Archives are excluded on purpose: docs/superpowers/ and .superpowers/ are
# dated records of what was planned and reviewed at the time. Rewriting them to
# match today's names would make them lie about their own past.
legacy_hits() {
  cd "$REPO_ROOT" || return 1
  # `git ls-files`, not a directory walk: a walk also reads whatever else sits in
  # the workspace (a consumer checked out beside this one by a smoke run, with
  # its dated plan archives that name the old prefix on purpose). Tracked files
  # are exactly this repo.
  #
  # CHANGELOG.md is excluded for the same reason as the archives: release-please
  # generates it from commit subjects, and those subjects are what they were
  # when written. Rewriting them to match today's names would make the changelog
  # lie about its own history.
  #
  # This file is excluded from its own search: it names the old prefix to
  # explain what was renamed. A check that reads its own explanation as a
  # violation is a false positive waiting to happen. The archives below are
  # dated records of what was planned at the time.
  git ls-files -z |
    grep -zv '^docs/superpowers/' |
    grep -zv '^test/no-legacy-prefix.bats$' |
    grep -zv '^CHANGELOG.md$' |
    grep -zv '^test/fixtures/consumer/pnpm-lock.yaml$' |
    xargs -0 grep -nIi 'rnw' 2>/dev/null | drop_integrity_hashes || true
}

# drop_integrity_hashes - drop the grep hits (FILE:LINE:TEXT) whose text is a
# lockfile's `integrity: sha512-...`, kept or changed in a patch: a base64
# digest spells rnw by chance (a consumer migration's lockfile diff under
# test/integration/consumer-migrations/ can hold several), and it names nothing.
drop_integrity_hashes() {
  grep -vE '^[^:]+:[0-9]+:[-+ ]?[[:space:]]*(resolution: )?\{?integrity: sha[0-9]+-' || true
}

@test "no RNW_ variable, \$RNW or .rnw path survives outside the archives" {
  hits="$(legacy_hits)"
  [ -z "$hits" ] || fail "the old prefix is still here - a half-finished rename reads worse than either name alone:
$hits"
}

@test "a lockfile's integrity digest is not a hit, and a name on any other line still is" {
  hits="$(printf '%s\n' \
    'a.patch:674:-    resolution: {integrity: sha512-0FabLIjd4M/dm8VFI86RMaLLdgepzbdfiAL2R8cr7V81OYYrP1w7Z73KfAwPK5h9SrEBXTzNG2y+mBwPo9xRnw==}' \
    'b.patch:9:+    integrity: sha512-abcRNWdef==' \
    'c.sh:3:export RNW_MAESTRO_FLOWS=1' \
    'd.patch:4:+  resolution: {tarball: x} # RNW_ITEM' | drop_integrity_hashes)"
  [ "$hits" = "$(printf '%s\n' 'c.sh:3:export RNW_MAESTRO_FLOWS=1' 'd.patch:4:+  resolution: {tarball: x} # RNW_ITEM')" ] \
    || fail "the filter kept a digest or dropped a name: $hits"
}

@test "no file or directory is named with the old prefix" {
  cd "$REPO_ROOT" || fail "cannot reach the repo root"
  # Tracked paths only, for the same reason as above.
  found="$(git ls-files | grep -i 'rnw' || true)"
  [ -z "$found" ] || fail "these paths still carry the old prefix: $found"
}

# The checkout directory's name appears in consumer-facing advice (exclude it
# from Biome, knip and CodeQL) and in this repo's own shape tests. Those two
# have to agree, or the guide tells consumers to ignore a directory that is no
# longer there.
@test "the guide and the workflows agree on the checkout directory name" {
  require_cmd yq
  grep -qF '.workflows' "$REPO_ROOT/docs/consumer-guide.md" \
    || fail "the consumer guide no longer names the checkout directory"
  paths="$(yq -r '.jobs[].steps[]? | select(.uses? == "actions/checkout@v7") | .with.path // ""' \
    "$REPO_ROOT/.github/workflows/check.yml" | grep -v '^$' | sort -u)"
  [ "$paths" = ".workflows" ] \
    || fail "check.yml checks out to '$paths', which is not the directory the guide documents"
}
