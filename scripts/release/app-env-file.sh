#!/usr/bin/env bash
# app-env-file.sh write|remove - the app's build-time env file, from a secret.
#
# An app that reads build-time values from a dotenv file (react-native-config's
# ENVFILE, Expo's .env) keeps that file out of git and hands its whole text to
# the build as the APP_ENV_FILE secret. `write` puts it at the app-env-file
# input's path under the app's directory, readable by the runner user alone,
# before prebuild and the build lane; `remove` deletes it again right after the
# build lane, whether the build passed or not.
#
#   write   WORKFLOWS_APP_ENV (the secret's text, empty or unset: nothing to
#           write) and WORKFLOWS_APP_ENV_FILE (the path, relative to the app's
#           directory, default .env). Each value in it is masked in the log,
#           since a secret of several lines is not masked line by line; the
#           names are logged, never a value. The path written is published as
#           WORKFLOWS_APP_ENV_WRITTEN for `remove`.
#   remove  Deletes WORKFLOWS_APP_ENV_WRITTEN when `write` wrote it.
#
# A path that leaves the app's directory, or one the checkout already holds
# (a committed file the secret would overwrite), fails before anything is
# written. The values reach the app itself: react-native-config compiles them
# into BuildConfig and the iOS plist, so this keeps them out of the repository
# and the log, not out of the binary.
set -euo pipefail
source "$(dirname "$0")/../lib/common.sh"

usage="usage: app-env-file.sh write|remove"

# mask_values FILE - a ::add-mask:: line for each non-empty value of a
# KEY=VALUE line, read as dotenv reads it; comments and blank lines are not
# assignments.
#   - A quoted value ("..." or '...') is masked without its quotes, and without
#     an inline comment after them (KEY="value" # note masks value).
#   - An unquoted value is masked both without and with its inline comment.
#   - A " or ' with no closing quote on its line opens a value that spans
#     lines: each line of it is masked, up to the line that ends in the quote
#     that opened it (optionally followed by a comment). A quote of the other
#     kind inside it does not close it.
mask_values() {
  local line value q rest open='' close quoted whole commented
  while IFS= read -r line || [ -n "$line" ]; do
    line="${line%$'\r'}"
    if [ -n "$open" ]; then
      close="^(.*)${open}[[:space:]]*(#.*)?$"
      if [[ "$line" =~ $close ]]; then
        open=''
        line="${BASH_REMATCH[1]}"
      fi
      [ -z "$line" ] || printf '::add-mask::%s\n' "$line"
      continue
    fi
    [[ "$line" =~ ^[[:space:]]*(export[[:space:]]+)?[A-Za-z_][A-Za-z0-9_]*=(.*)$ ]] || continue
    value="${BASH_REMATCH[2]}"
    q="${value:0:1}"
    case "$q" in
      \" | \')
        rest="${value:1}"
        if [[ "$rest" != *"$q"* ]]; then
          open="$q"
          value="$rest"
        else
          quoted="^${q}([^${q}]*)${q}[[:space:]]*(#.*)?$"
          whole="^${q}(.*)${q}$"
          commented="^${q}(.*)${q}[[:space:]]+#"
          if [[ "$value" =~ $quoted ]] || [[ "$value" =~ $whole ]]; then
            value="${BASH_REMATCH[1]}"
          elif [[ "$value" =~ $commented ]]; then
            # A quote inside the value, then a comment: mask the part inside
            # the outer quotes, and the whole raw value below.
            printf '::add-mask::%s\n' "${BASH_REMATCH[1]}"
          fi
        fi
        ;;
      *)
        # An unquoted value ends at a whitespace-then-# comment: mask that part too.
        if [[ "$value" =~ ^(.*[^[:space:]])[[:space:]]+\#.*$ ]]; then
          printf '::add-mask::%s\n' "${BASH_REMATCH[1]}"
        fi
        ;;
    esac
    [ -z "$value" ] || printf '::add-mask::%s\n' "$value"
  done < "$1"
}

names() {
  sed -n 's/^[[:space:]]*\(export[[:space:]][[:space:]]*\)\{0,1\}\([A-Za-z_][A-Za-z0-9_]*\)=.*/\2/p' "$1" | paste -sd, - | sed 's/,/, /g'
}

write() {
  local content="${WORKFLOWS_APP_ENV:-}" path="${WORKFLOWS_APP_ENV_FILE:-.env}" root dest count list refused
  if [ -z "$content" ]; then
    log "APP_ENV_FILE not set - no app env file written"
    return 0
  fi
  # An absolute path and any `..` leave the app's directory; an empty one is
  # the default, .env.
  case "/$path/" in
    //* | */../*) die_fix "app-env-file '$path' is not a path inside the app's directory" \
      "Set app-env-file to a file name relative to working-directory, such as .env or .env.ci." the-apps-env-file ;;
  esac
  root="$(consumer_root)"
  dest="$root/$path"
  [ ! -e "$dest" ] && [ ! -L "$dest" ] || die_fix "app-env-file '$path' is already in the checkout, and APP_ENV_FILE would overwrite it" \
    "Point app-env-file at a file the repository does not commit (such as .env.ci), and have the app read that one (react-native-config: ENVFILE in environment-variables)." the-apps-env-file
  [ -d "$(dirname "$dest")" ] || die_fix "app-env-file '$path' is in a directory the checkout does not have" \
    "Set app-env-file to a file in a directory the repository commits, such as .env.ci at the app's root." the-apps-env-file
  # One trailing newline, however many the pasted secret ended with.
  while [[ "$content" == *$'\n' ]]; do content="${content%$'\n'}"; done
  refused="$(printf '%s\n' "$content" | sed -n 's/^[[:space:]]*\(export[[:space:]][[:space:]]*\)\{0,1\}\(EXPO_PUBLIC_[A-Za-z0-9_]*\)=.*/\2/p' | paste -sd, - | sed 's/,/, /g')"
  [ -z "$refused" ] || die_fix "APP_ENV_FILE holds $refused, which Expo inlines into the JavaScript bundle, and an OTA update is built without the env file" \
    "Move $refused to the environment-variables input: the builds and publish-ota.yml both receive it. The env file is for values native build steps read." the-apps-env-file
  (
    umask 077
    printf '%s\n' "$content" > "$dest"
  )
  mask_values "$dest"
  count="$(grep -cE '^[[:space:]]*(export[[:space:]]+)?[A-Za-z_][A-Za-z0-9_]*=' "$dest" || true)"
  [ "$count" -gt 0 ] || { rm -f "$dest"; die_fix "APP_ENV_FILE holds no KEY=VALUE line" \
    "Paste the whole env file into the APP_ENV_FILE secret: one NAME=value per line." the-apps-env-file; }
  list="$(names "$dest")"
  gh_env WORKFLOWS_APP_ENV_WRITTEN "$dest"
  log "APP_ENV_FILE -> $path ($count variable(s): $list)"
}

remove() {
  local dest="${WORKFLOWS_APP_ENV_WRITTEN:-}"
  if [ -z "$dest" ]; then
    log "no app env file was written - nothing to remove"
    return 0
  fi
  rm -f "$dest" || die "could not remove the app env file $dest"
  log "removed the app env file $dest"
}

case "${1:-}" in
  write)
    group "Write the app env file"
    write
    endgroup
    ;;
  remove)
    remove
    ;;
  *) die "$usage" ;;
esac
