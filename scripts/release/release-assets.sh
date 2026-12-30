#!/usr/bin/env bash
# Create or move a GitHub release and attach the fixed release asset set.
#
# Usage: release-assets.sh MODE
#   create-prerelease  create (or update) $TAG as a pre-release at $TARGET_SHA.
#                      $TARGET_SHA applies to *creation* only: once the tag
#                      exists, GitHub ignores a release's target_commitish, so
#                      a re-run after a force-push updates the release but
#                      leaves the tag on the original commit. Delete the tag if
#                      it really has to move.
#   promote            take $TAG out of pre-release, without making it latest
#   latest             take $TAG out of pre-release and mark it latest
#   append             append a section to $TAG's existing body (body only:
#                      this mode uploads nothing and does not touch SHA256SUMS)
#
# Every mode except `append` uploads whatever of the fixed asset set is present in
# $WORKFLOWS_ASSETS_DIR (`--clobber`, so re-running a stage is safe) together with a
# freshly computed SHA256SUMS. The list is fixed on purpose: a release whose
# assets vary run to run cannot be verified by a downstream script.
#
# `promote` also carries assets forward: with $FROM_TAG set it downloads every
# asset of that pre-release, so the promoted release ships the exact binaries
# that were tested rather than a rebuild. $DELETE_SOURCE then removes the
# pre-release and its tag once the upload has succeeded.
#
# The carried-forward files never overwrite this run's: they land in a scratch
# directory and are copied into $WORKFLOWS_ASSETS_DIR only where no file of that name
# is already there. Both sides carry build-info.json, store-notes.json,
# store-notes.txt and release-notes.md, and the source is by definition an *earlier*
# stage - promoting a beta from an internal pre-release with --clobber shipped
# the internal run's `"stage": "internal"` build-info and its commit-derived
# notes on the beta release, and handed that same build-info to the OTA
# fingerprint gate downstream as its baseline.
#
# How the build was signed is read from build-info.json's `artifacts`
# (artifact-hashes.sh records it; a promote takes it from the pre-release's
# copy). `promote` and `latest` leave an Android build signed with the
# development key out of the release: anyone can sign an update for it, and it
# can never be updated to the real app. The release then says so in its own
# section, and the pre-release is kept, $DELETE_SOURCE or not, because it has
# the only copy. A pre-release may carry such a build: that is what a store-free
# rehearsal is. iOS needs no such rule: a build made with signing off packages
# no .ipa.
#
# Env: TAG (required), TITLE, TARGET_SHA, RELEASE_NOTES_FILE, RELEASE_NOTES_TEXT, APPEND_TITLE, FROM_TAG,
#      DELETE_SOURCE, WORKFLOWS_ASSETS_DIR (default $WORKFLOWS_OUT/assets), GH_TOKEN,
#      GH_REPO.
set -euo pipefail
source "$(dirname "$0")/../lib/common.sh"
source "$(dirname "$0")/../lib/release-env.sh"
source "$(dirname "$0")/../lib/body-section.sh"
require_cmd gh

release_scripts="$(cd "$(dirname "$0")" && pwd)"
mode="${1:?usage: release-assets.sh create-prerelease|promote|latest|append}"
require_env TAG
tag="$TAG"
assets_dir="${WORKFLOWS_ASSETS_DIR:-$WORKFLOWS_OUT/assets}"

# The body scratch files sit in $RUNNER_TEMP and would die with the runner, but
# a local run should not litter and a leftover body must never be picked up by
# a later invocation.
body_file="${RUNNER_TEMP:-/tmp}/workflows-release-body.md"
stripped_file="$body_file.stripped"
# Where a $FROM_TAG release's assets are staged before being merged in.
carry_dir="${RUNNER_TEMP:-/tmp}/workflows-carry-assets"
# The section a release gets when its Android build is left out.
left_out_file="${RUNNER_TEMP:-/tmp}/workflows-android-left-out.md"
left_out_title='Android app not attached'
# The build record $tag already carries.
target_record="${RUNNER_TEMP:-/tmp}/workflows-target-build-info.json"
# shellcheck disable=SC2016 # at_exit runs it later, as a trap would
at_exit 'rm -f "$body_file" "$stripped_file" "$left_out_file" "$target_record" "${RUNNER_TEMP:-/tmp}/workflows-release-note.md"; rm -rf "$carry_dir"'

# The fixed asset set, as basename globs. Anything else in the directory is
# deliberately ignored rather than silently published.
ASSET_GLOBS=(
  'build-info.json'
  'store-notes.json'
  'store-notes.txt'
  'release-notes.md'
  '*.ipa'
  '*.aab'
  '*.apk'
  '*.dSYM.zip'
  'dsyms.zip'
  'mapping.txt'
)
# The ones among them that are the Android build.
ANDROID_GLOBS=('*.aab' '*.apk' 'mapping.txt')

assets=()
# collect_assets [DIR] - fill $assets with the fixed set found in DIR
# (default $assets_dir).
collect_assets() {
  local dir="${1:-$assets_dir}" g f
  assets=()
  [ -d "$dir" ] || return 0
  for g in "${ASSET_GLOBS[@]}"; do
    # Unquoted on purpose: $g is the glob pattern being expanded.
    # shellcheck disable=SC2086
    for f in "$dir"/$g; do
      if [ -f "$f" ]; then assets+=("$f"); fi
    done
  done
  # Explicit: the loop's last `[ -f ]` is the function's exit status otherwise,
  # and a non-matching final glob would abort the caller under errexit.
  return 0
}

# sha256_of FILE - one SHA256SUMS line for FILE: its digest, two spaces, its name.
sha256_of() {
  local digest
  digest="$(sha256_file "$1")" || return
  printf '%s  %s\n' "$digest" "$1"
}

# `gh release view >/dev/null 2>&1` collapses three different answers into one
# failing status: the release is genuinely absent, the API refused us (403), we
# were rate-limited (429), or the network dropped. Treating all of those as
# "absent" is what let a blip read as "already promoted and deleted" and carry a
# promote straight past the guard that refuses to publish an empty release.
#
# So: a 404 is an answer, and anything else is not. The message is matched rather
# than the status because `gh release view` exits 1 for every failure; the
# spellings below cover gh's own wording and the raw API's.
#
# Prints `present` or `absent` and returns 0 when it could tell; returns 1 when
# it could not, leaving the caller to decide (every caller here treats that as
# fatal, because guessing is what caused the problem).
release_state() {
  local t="$1" err rc
  err="$(gh release view "$t" 2>&1 >/dev/null)"
  rc=$?
  if [ "$rc" -eq 0 ]; then
    printf 'present\n'
    return 0
  fi
  case "$err" in
    *'release not found'* | *'Release not found'* | *'Not Found'* | *'HTTP 404'*)
      printf 'absent\n'
      return 0
      ;;
  esac
  log "::error::could not determine whether release $t exists: $err"
  return 1
}

# True only when the release is known to exist. A lookup that could not be made
# is fatal here rather than false: "we could not ask" must never become "it is
# not there".
release_exists() {
  local state
  state="$(release_state "$tag")" ||
    die "could not check whether release $tag exists - refusing to guess"
  [ "$state" = present ]
}

# upload_assets [required]
#
# With `required`, an empty asset set is fatal. `promote` and `latest` pass it:
# both take a release out of pre-release, and doing that with no binaries
# attached publishes an empty release to users - and under promote's
# DELETE_SOURCE the tested bytes are deleted right afterwards. There was a guard
# for exactly this, but it sat inside the carry-forward branch, so any path that
# skipped that branch (including a failed $FROM_TAG lookup) walked past it.
#
# create-prerelease stays permissive: it legitimately runs before a platform has
# finished building, and the assets arrive on a later re-run with --clobber.
upload_assets() {
  local required="${1:-}" a
  collect_assets
  if [ "${#assets[@]}" -eq 0 ]; then
    if [ "$required" = required ]; then
      die "no release assets found in $assets_dir; refusing to publish $tag as an empty release"
    fi
    log "no release assets found in $assets_dir - nothing to upload"
    return 0
  fi
  # Basenames only: the checksum file ships next to the assets on the release
  # page, where the absolute path of a runner's temp directory is noise.
  (
    cd "$assets_dir"
    : > SHA256SUMS
    for a in "${assets[@]}"; do sha256_of "$(basename "$a")" >> SHA256SUMS; done
  )
  assets+=("$assets_dir/SHA256SUMS")
  group "upload ${#assets[@]} assets to $tag"
  # --clobber replaces an asset already uploaded, so a repeat after a dropped
  # connection overwrites rather than duplicates: safe to try again.
  retry_command 3 15 -- gh release upload "$tag" "${assets[@]}" --clobber
  endgroup
}

# android_signing RECORD - how the Android build that the build-info.json RECORD
# describes was signed, on stdout: `release`, `development`, or `unrecorded` for
# a record that does not say or is not there.
android_signing() {
  [ -f "$1" ] || { printf 'unrecorded\n'; return 0; }
  # The record comes first: merge-build-info.mjs runs its own program when it is
  # the first argument.
  # shellcheck disable=SC2016 # JavaScript, not shell
  node --input-type=module -e '
    const { readJson } = await import(process.argv[2]);
    try {
      console.log(readJson(process.argv[1]).artifacts?.androidSigning ?? "unrecorded");
    } catch (error) {
      console.error(`::error::${error.message}`);
      process.exitCode = 1;
    }' "$1" "$release_scripts/merge-build-info.mjs"
}

# has_android_build - whether $assets_dir holds an .aab or an .apk.
has_android_build() {
  local f
  for f in "$assets_dir"/*.aab "$assets_dir"/*.apk; do
    [ ! -f "$f" ] || return 0
  done
  return 1
}

# leave_out_development_build - decide $android_build (none, attached or
# left-out), and take the Android files out of the asset set when it is
# left-out. Runs before the release leaves pre-release, so an unreadable record
# stops it with nothing published.
android_build=none
leave_out_development_build() {
  local signing g android kept=()
  has_android_build || return 0
  require_cmd node
  signing="$(android_signing "$assets_dir/build-info.json")" || die "could not read how the Android build of $tag was signed - refusing to publish it on a guess"
  android_build=attached
  case "$signing" in
    release) return 0 ;;
    development) ;;
    *)
      log "::warning::the build record of $tag does not say how its Android app was signed - attaching it as it is"
      return 0
      ;;
  esac
  android_build=left-out
  for g in "${ASSET_GLOBS[@]}"; do
    for android in "${ANDROID_GLOBS[@]}"; do [ "$g" != "$android" ] || continue 2; done
    kept+=("$g")
  done
  ASSET_GLOBS=("${kept[@]}")
  # shellcheck disable=SC2016 # the backticks are Markdown
  {
    printf 'The Android app of this version was built with signing off, so it carries the development key and is not attached: '
    printf 'an app installed from it could never be updated to the real one.'
    [ -z "${FROM_TAG:-}" ] || printf ' The build itself stays on the pre-release `%s`.' "$FROM_TAG"
    printf '\n\nTurn Android signing on (`android-signing-enabled`) for the next release to carry its Android app.\n'
  } > "$left_out_file"
  log "::warning::the Android app of $tag is signed with the development key - left out of the release"
  gh_summary "### $tag: $left_out_title" "" "$(cat "$left_out_file")"
}

# refuse_attached_development_build - stop when $tag itself already has an
# Android app signed with the development key. An upload replaces files of the
# same name and removes none, so leaving the build out of this run's files would
# still publish that one. Refused rather than deleted: it may be the only copy.
# With an Android build of this run's own to attach, that one takes its place.
refuse_attached_development_build() {
  local names signing=development
  [ "$android_build" != attached ] || return 0
  names="$(gh release view "$tag" --json assets --jq '.assets[].name')" || die "could not list the assets of $tag"
  grep -qE '\.(aab|apk)$' <<< "$names" || return 0
  if [ "$android_build" = none ]; then
    grep -qx 'build-info.json' <<< "$names" || return 0
    require_cmd node
    gh release download "$tag" --pattern build-info.json --output - > "$target_record" ||
      die "could not download the build record of $tag"
    signing="$(android_signing "$target_record")" || die "could not read how the Android build of $tag was signed - refusing to publish it on a guess"
  fi
  [ "$signing" != development ] ||
    die "$tag already has an Android app signed with the development key; delete its .aab, .apk and mapping.txt, or build with android-signing-enabled, then run this again"
}

# note_left_out_build - make the release's body say what leave_out_development_build
# decided: the section when the build was left out, and no such section when one
# was attached (a tag promoted again once signing is on).
note_left_out_build() {
  local begin_marker end_marker
  [ "$android_build" != none ] || return 0
  gh release view "$tag" --json body --jq '.body' > "$body_file"
  if [ "$android_build" = left-out ]; then
    {
      strip_section_block "$body_file" "$left_out_title"
      render_section_block "$left_out_title" "$left_out_file"
    } > "$stripped_file"
  else
    section_markers "$left_out_title"
    grep -qxF "$begin_marker" "$body_file" || return 0
    strip_section_block "$body_file" "$left_out_title" > "$stripped_file"
  fi
  gh release edit "$tag" --notes-file "$stripped_file"
}

# Optional gh flags are built as arrays so an unset variable contributes no
# argument at all (an empty quoted "" would become a literal empty argument).
title_args=()
[ -z "${TITLE:-}" ] || title_args=(--title "$TITLE")
# $RELEASE_NOTES_TEXT is notes given as text rather than as a file from an artifact. A
# caller whose section is a line it composes from its own inputs - a production
# stage: the action, the platforms, the rollout - otherwise needs a whole job to
# upload that line as an artifact first. It wins over $RELEASE_NOTES_FILE.
if [ -n "${RELEASE_NOTES_TEXT:-}" ]; then
  RELEASE_NOTES_FILE="${RUNNER_TEMP:-/tmp}/workflows-release-notes-text.md"
  printf '%s\n' "$RELEASE_NOTES_TEXT" > "$RELEASE_NOTES_FILE"
fi
notes_args=()
if [ -n "${RELEASE_NOTES_FILE:-}" ] && [ -f "$RELEASE_NOTES_FILE" ]; then
  notes_args=(--notes-file "$RELEASE_NOTES_FILE")
fi

# $BODY_NOTE goes at the top of the body, at creation time. It exists so a
# release can say something about itself that the notes cannot know - today,
# that store uploads were switched off and this build never reached a store.
#
# At creation rather than through a follow-up `append`: an appended marker
# leaves a window, however short, in which the release reads as an ordinary
# store build, and anyone watching the releases page during that window is
# misled by a release we deliberately marked.
#
# With no notes file, `--generate-notes` and a notes file combine: gh prepends
# the provided notes to the ones it generates, which is exactly the shape
# wanted here ("Additional release notes can be prepended", gh release create
# --help). So both paths end up with the note first and the real notes below.
# Recorded before $BODY_NOTE rewrites notes_args below: the create path decides
# whether to ask gh to generate notes by checking whether any were supplied, and
# a note alone must not be mistaken for supplied notes.
had_notes_file=false
[ "${#notes_args[@]}" -eq 0 ] || had_notes_file=true

if [ -n "${BODY_NOTE:-}" ]; then
  note_file="${RUNNER_TEMP:-/tmp}/workflows-release-note.md"
  {
    printf '> [!NOTE]\n'
    # One blockquote line per input line, so a multi-line note stays inside the
    # admonition rather than half of it falling out into the body.
    while IFS= read -r line; do printf '> %s\n' "$line"; done <<< "$BODY_NOTE"
    printf '\n'
  } > "$note_file"
  if [ "$had_notes_file" = true ]; then
    cat "$RELEASE_NOTES_FILE" >> "$note_file"
  fi
  notes_args=(--notes-file "$note_file")
  # The same fact in the run summary. The release body is the durable record,
  # but someone looking at a green run wants to know there and then that it did
  # not do what a release run usually does, without opening the release.
  if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
    gh_summary "### $tag" "" "$BODY_NOTE"
  fi
fi
# `--target` creates the tag; a tag that already exists (reserved in Prepare,
# see reserve-tag.sh) is used as it is, which creates no ref and so cannot be
# refused by GitHub's rule about tags on commits whose workflow files differ
# from the default branch tip. A lookup that could not be made is fatal inside
# gh_ref_exists rather than "no tag": passing --target on a guess is what this
# check is here to prevent.
target_args=()
if [ -n "${TARGET_SHA:-}" ]; then
  if gh_ref_exists "tags/$tag"; then
    log "tag $tag already exists - creating the release on it, no --target"
  else
    target_args=(--target "$TARGET_SHA")
  fi
fi

case "$mode" in
  create-prerelease)
    if release_exists; then
      log "release $tag already exists - updating it in place"
      gh release edit "$tag" --prerelease --draft=false "${title_args[@]+"${title_args[@]}"}" \
        "${notes_args[@]+"${notes_args[@]}"}"
    else
      # `--generate-notes` alongside a notes file is deliberate, not a conflict:
      # gh prepends the supplied notes to the generated ones, so a body note
      # lands above real release notes instead of replacing them.
      if [ "$had_notes_file" = false ]; then
        notes_args+=(--generate-notes)
      fi
      gh release create "$tag" --prerelease \
        "${title_args[@]+"${title_args[@]}"}" \
        "${target_args[@]+"${target_args[@]}"}" \
        "${notes_args[@]}"
    fi
    upload_assets
    ;;
  promote)
    release_exists || die "release $tag does not exist - run create-prerelease first"
    if [ -n "${FROM_TAG:-}" ]; then
      mkdir -p "$assets_dir"
      # A re-run of a promote that already deleted its source must not fail:
      # the assets are on the target release by then, so a missing source is
      # information, not an error. A lookup that *failed* is a different thing
      # entirely and is fatal - taking that branch skips the empty-release guard
      # below and publishes whatever happens to be lying in $assets_dir.
      from_state="$(release_state "$FROM_TAG")" ||
        die "could not check whether $FROM_TAG exists - refusing to promote on a guess"
      if [ "$from_state" = present ]; then
        group "carry assets forward from $FROM_TAG"
        rm -rf "$carry_dir"
        mkdir -p "$carry_dir"
        gh release download "$FROM_TAG" --dir "$carry_dir" --clobber ||
          die "could not download the assets of $FROM_TAG"
        collect_assets "$carry_dir"
        # An empty carry is fatal, and fatal *here*: one step further on, the
        # release would be taken out of pre-release with no binaries attached
        # and, with DELETE_SOURCE, the tested bytes deleted right after. This is
        # what a from-tag pointing at a release that never got its assets (a
        # BUILD_NUMBER_OFFSET changed between stages, say) looks like.
        [ "${#assets[@]}" -gt 0 ] ||
          die "$FROM_TAG carries none of the expected release assets; refusing to promote an empty release"
        for f in "${assets[@]}"; do
          if [ -e "$assets_dir/$(basename "$f")" ]; then
            log "keeping this run's $(basename "$f") - not overwriting it with $FROM_TAG's copy"
          else
            cp "$f" "$assets_dir/"
          fi
        done
        # The record stays this run's, plus what the pre-release's says about
        # the binaries that came with it: their digests and how they were
        # signed. This run's own answers come last, so they win key by key.
        if [ -f "$carry_dir/build-info.json" ]; then
          require_cmd node
          node "$release_scripts/merge-build-info.mjs" "$assets_dir/build-info.json" \
            "$carry_dir/build-info.json" "$assets_dir/build-info.json"
        fi
        ls -l "$assets_dir" >&2
        endgroup
      else
        log "source pre-release $FROM_TAG does not exist (already promoted and deleted?) - continuing with whatever is in $assets_dir"
      fi
    fi
    leave_out_development_build
    refuse_attached_development_build
    # --latest=false on purpose: promoting a staged build out of pre-release is
    # not the same decision as declaring it the latest release.
    gh release edit "$tag" --prerelease=false --latest=false "${title_args[@]+"${title_args[@]}"}"
    # SHA256SUMS is regenerated here over the merged set (carried-forward assets
    # plus this run's), so it describes the release that actually exists.
    upload_assets required
    note_left_out_build
    # Only after the upload succeeded: deleting the source first would leave no
    # copy of the binaries anywhere if the upload then failed.
    if [ "$android_build" = left-out ]; then
      log "keeping ${FROM_TAG:-every other release} - the Android build left out of $tag is not copied anywhere else"
    elif [ -n "${FROM_TAG:-}" ] && [ "${DELETE_SOURCE:-false}" = "true" ]; then
      from_state="$(release_state "$FROM_TAG")" ||
        die "could not check whether $FROM_TAG still exists - refusing to guess before a delete"
      if [ "$from_state" = present ]; then
        group "delete source pre-release $FROM_TAG"
        gh release delete "$FROM_TAG" --yes --cleanup-tag
        endgroup
      else
        log "source pre-release $FROM_TAG is already gone - nothing to delete"
      fi
    fi
    ;;
  latest)
    release_exists || die "release $tag does not exist - run create-prerelease first"
    leave_out_development_build
    refuse_attached_development_build
    gh release edit "$tag" --prerelease=false --latest "${title_args[@]+"${title_args[@]}"}"
    upload_assets required
    note_left_out_build
    ;;
  append)
    release_exists || die "release $tag does not exist - nothing to append to"
    [ "${#notes_args[@]}" -eq 2 ] || die "append needs RELEASE_NOTES_FILE pointing at an existing section file, or RELEASE_NOTES_TEXT"
    title="${APPEND_TITLE:-Update}"
    # Re-running a failed job is the ordinary way an Actions failure is
    # recovered (it is why the asset upload uses --clobber), so append has to be
    # idempotent too: the block is stripped and re-added, never stacked. The
    # marker format and the strip live in scripts/lib/body-section.sh, shared
    # with the release PR body (pr-store-notes.sh).
    gh release view "$tag" --json body --jq '.body' > "$body_file"
    {
      strip_section_block "$body_file" "$title"
      render_section_block "$title" "$RELEASE_NOTES_FILE"
    } > "$stripped_file"
    gh release edit "$tag" --notes-file "$stripped_file"
    # No upload_assets here, deliberately. `append` records what a store action
    # did (a rollout percentage, a halt) from a job that has no binaries staged:
    # an upload would attach nothing and, worse, regenerate SHA256SUMS over
    # whatever happens to be in $WORKFLOWS_ASSETS_DIR - replacing the checksum file
    # that describes the release's real assets with one computed from an empty
    # or partial directory. append touches the body, nothing else.
    ;;
  *)
    die "unknown mode '$mode' (create-prerelease|promote|latest|append)"
    ;;
esac

log "release $tag: $mode done"
gh_output tag "$tag"
gh_output url "$(gh release view "$tag" --json url --jq '.url')"
exit
