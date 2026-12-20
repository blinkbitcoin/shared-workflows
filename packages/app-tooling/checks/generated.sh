#!/usr/bin/env bash
# The generated-file drift gate: regenerate what the consumer's generators write
# - gen:i18n (the translation catalogs) and gen:graphql (the typed GraphQL
# documents), whichever of the two it has - and fail when that modified, deleted
# or added a file, i.e. the output is stale against its sources. The comparison
# is with the working tree as it was just before the generator ran, not with
# HEAD: in CI that is the commit, and on a developer machine up-to-date output
# that is not committed yet passes rather than failing as "uncommitted".
#
# I18N_PATHS and GRAPHQL_PATHS: the space-separated pathspecs each generator
# writes (defaults src/i18n/locales and src/graphql/generated). A consumer with
# neither generator has nothing to check and is told to switch the gate off.
set -euo pipefail
source "$(dirname "$0")/../lib/common.sh"
source "$(dirname "$0")/../lib/git-clean.sh"
require_cmd git node

root="$(consumer_root)"

ran=0
# The running check's snapshot index, removed on any exit: a generator that
# fails stops the script before check's own rm.
snapshot=''
# shellcheck disable=SC2016 # at_exit runs it later, as a trap would
at_exit 'rm -f "$snapshot"'
# check SCRIPT PATH... - run SCRIPT, then fail on any drift under the paths.
check() {
  local script="$1"
  shift
  # package_json_has dies on a package.json that does not parse, rather than
  # reading it as "no such script" and skipping the generator.
  if ! package_json_has scripts "$script" "$root"; then
    log "generated: no \"$script\" script, so nothing of it to check"
    return 0
  fi
  snapshot="$(mktemp)"
  (cd "$root" && snapshot_paths "$snapshot" "$@")
  bash "$(dirname "$0")/run-script.sh" "$script"
  (cd "$root" && assert_unchanged_since "$snapshot" "$@") ||
    die "$script changed its output in: $* - it is stale against its sources (run \"pnpm run $script\" and commit the result)"
  rm -f "$snapshot"
  snapshot=''
  ran=$((ran + 1))
}

# shellcheck disable=SC2206 # I18N_PATHS is an intentionally space-separated list of pathspecs
i18n_paths=(${I18N_PATHS:-src/i18n/locales})
# shellcheck disable=SC2206 # GRAPHQL_PATHS is an intentionally space-separated list of pathspecs
graphql_paths=(${GRAPHQL_PATHS:-src/graphql/generated})
check gen:i18n "${i18n_paths[@]}"
check gen:graphql "${graphql_paths[@]}"

[ "$ran" -gt 0 ] ||
  die "generated: the consumer has neither a \"gen:i18n\" nor a \"gen:graphql\" script, so there is nothing generated to check - add one, or pass generated: false in your caller"
exit
