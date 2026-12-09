#!/usr/bin/env bash
# Set up, update, inspect or remove the self-hosted macOS runner on a Mac over
# ssh, from a laptop. An app runs it as `pnpm exec setup-macos-runner`, from
# the app-tooling package it has installed; a contributor runs
# scripts/runner/remote-setup.sh from a checkout of this repository, which is
# the same thing.
#
# It packs the runner files from the tree it sits in (runner/, lib/ and setup/:
# the package's root, or a checkout's scripts/, as they are on disk) into a
# tarball, copies it to the Mac with scp, unpacks it into
# ~/macos-runner/<version> and points ~/macos-runner/current at it, so the Mac
# needs no access to GitHub for it. <version> is the package's version, or in a
# checkout `git describe --always --dirty` (a tag and commit count when there
# is a tag, then the short commit, and -dirty for uncommitted changes, which
# are shipped too). It mints the registration token with your own `gh` login
# when the runner is not yet registered, runs runner/host-setup.sh from
# ~/macos-runner/current in a terminal, keeps the newest two versions there and
# deletes older ones, and checks that the runner came online.
#
#   remote-setup.sh HOST URL [--labels L] [--name N] [--group G] [--yes]   set up or update the runner
#   remote-setup.sh HOST --status                                           show its state
#   remote-setup.sh HOST URL --remove                                       stop, uninstall, unregister
#
# HOST is anything ssh accepts: an alias from ~/.ssh/config, or user@host.
# URL is https://github.com/<owner> for an organisation runner, or
# https://github.com/<owner>/<repository> for a repository runner.
# --labels, --name and --group apply when the runner registers (host-setup.sh's
# RUNNER_LABELS, RUNNER_NAME and RUNNER_GROUP); --yes makes the changes
# host-setup.sh would otherwise ask about.
#
# Environment:
#   REMOTE_RUNNER_HOME         where the runner files are unpacked on the Mac,
#                              relative to its home (default macos-runner)
#   RUNNER_DIR                 the runner's directory on the Mac, relative to its
#                              home or absolute (default actions-runner)
#   REMOTE_SETUP_WAIT_SECONDS  how long to wait for the runner to show as online
#                              on GitHub (default 60)
#   REMOTE_SETUP_COMMAND       the name the usage shows (default remote-setup.sh);
#                              the package's setup-macos-runner sets it
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd -P)"
. "$here/../lib/common.sh"

command_name="${REMOTE_SETUP_COMMAND:-remote-setup.sh}"
usage() {
  printf 'usage:\n' >&2
  printf '  %s HOST URL [--labels L] [--name N] [--group G] [--yes]   set up or update the runner\n' "$command_name" >&2
  printf '  %s HOST --status                                           show its state\n' "$command_name" >&2
  printf '  %s HOST URL --remove                                       stop, uninstall, unregister\n' "$command_name" >&2
  die "$1"
}

mode=setup host="" url="" labels="" name="" runner_group="" yes=0
positionals=()
while [ "$#" -gt 0 ]; do
  case "$1" in
    --status | --remove)
      [ "$mode" = setup ] || usage "--status and --remove do not go together"
      mode="${1#--}"
      ;;
    --labels | --name | --group)
      [ "$#" -ge 2 ] && [ -n "$2" ] || usage "$1 needs a value"
      case "$1" in
        --labels) labels="$2" ;;
        --name) name="$2" ;;
        --group) runner_group="$2" ;;
      esac
      shift
      ;;
    --yes | -y) yes=1 ;;
    -*) usage "unknown argument: $1" ;;
    *) positionals+=("$1") ;;
  esac
  shift
done
[ "${#positionals[@]}" -le 2 ] || usage "too many arguments: ${positionals[*]}"
host="${positionals[0]:-}"
url="${positionals[1]:-}"
[ -n "$host" ] || usage "no HOST given"
if [ "$mode" != status ]; then
  [ -n "$url" ] || usage "no URL given"
fi

runner_home="${REMOTE_RUNNER_HOME:-macos-runner}"
runner_dir="${RUNNER_DIR:-actions-runner}"
REMOTE_SETUP_WAIT_SECONDS="${REMOTE_SETUP_WAIT_SECONDS:-60}"
require_uint REMOTE_SETUP_WAIT_SECONDS:"seconds to wait for the runner to show as online"
wait_seconds="$REMOTE_SETUP_WAIT_SECONDS"
case "$runner_home" in
  '' | /*) die "REMOTE_RUNNER_HOME must be a path relative to the Mac's home (got '$runner_home')" ;;
esac
# How many unpacked versions stay on the Mac after a successful setup: the
# active one and the one before it, to go back to.
kept_versions=2

# The owner, and the repository when the URL names one; api is the REST path
# both the token and the runner list hang off.
owner="" repository="" api=""
if [ -n "$url" ]; then
  pattern='^https://github\.com/([A-Za-z0-9][A-Za-z0-9-]*)(/([A-Za-z0-9._-]+))?/?$'
  [[ "$url" =~ $pattern ]] ||
    usage "URL must be https://github.com/<owner> (an organisation) or https://github.com/<owner>/<repository> (got '$url')"
  owner="${BASH_REMATCH[1]}"
  repository="${BASH_REMATCH[3]}"
  if [ -n "$repository" ]; then
    api="repos/$owner/$repository"
    url="https://github.com/$owner/$repository"
  else
    api="orgs/$owner"
    url="https://github.com/$owner"
  fi
fi

# The commands run on the Mac, one script for every read, the unpacking and the pruning,
# chosen by its first argument. It is sent on ssh's stdin (`bash -s`), so no
# quoting is nested: its arguments are quoted once, with printf %q.
# shellcheck disable=SC2016 # expanded on the Mac, not here
remote_script='set -euo pipefail
action="$1"
under_home() { case "$1" in /*) printf "%s\n" "$1" ;; *) printf "%s\n" "$HOME/$1" ;; esac; }
# The service name svc.sh recorded: RUNNER_DIR/.service holds the plist path.
service_name() {
  local plist
  plist="$(cat "$1/.service" 2>/dev/null)" || return 1
  plist="${plist##*/}"
  [ -n "$plist" ] || return 1
  printf "%s\n" "${plist%.plist}"
}
# Whether that service is loaded in the GUI domain, where the simulator works.
in_gui_session() {
  local service
  service="$(service_name "$1")" || return 1
  launchctl print "gui/$(id -u)/$service" >/dev/null 2>&1
}
case "$action" in
  ship)
    # Unpacked beside the versions first, then moved into place, so a failed
    # unpack leaves current and every version as they were.
    home="$HOME/$2" version="$3" archive="$HOME/$2.tar.gz" staging=""
    trap "rm -f \"$archive\"; [ -z \"\$staging\" ] || rm -rf \"\$staging\"" EXIT
    mkdir -p "$home"
    staging="$(mktemp -d "$home/.unpack.XXXXXX")"
    tar -xzf "$archive" -C "$staging"
    rm -rf "${home:?}/$version"
    mv "$staging" "$home/$version"
    staging=""
    ln -sfn "$version" "$home/current"
    ;;
  prune)
    # Keeps the active version and the newest others up to the count, by when
    # each was unpacked; deletes the rest and names each one.
    home="$HOME/$2" keep="$3"
    active="$(readlink "$home/current" 2>/dev/null || true)"
    kept=0
    [ -z "$active" ] || kept=1
    entries="$(ls -t "$home")"
    while IFS= read -r entry; do
      case "$entry" in "" | current | "$active") continue ;; esac
      [ -d "$home/$entry" ] && [ ! -L "$home/$entry" ] || continue
      if [ "$kept" -lt "$keep" ]; then
        kept=$((kept + 1))
      else
        rm -rf "${home:?}/$entry"
        printf "removed %s\n" "$entry"
      fi
    done <<<"$entries"
    ;;
  configured)
    if [ -f "$(under_home "$2")/.runner" ]; then echo yes; else echo no; fi
    ;;
  facts)
    dir="$(under_home "$2")"
    service="$(service_name "$dir")" || service=""
    printf "service=%s\n" "$service"
    # agentName from the JSON in .runner; a byte order mark before it is
    # passed over by the leading .*
    runner="$(sed -n "s/.*\"agentName\"[[:space:]]*:[[:space:]]*\"\([^\"]*\)\".*/\1/p" "$dir/.runner" 2>/dev/null | head -n 1)" || runner=""
    printf "runner=%s\n" "$runner"
    if in_gui_session "$dir"; then echo gui=yes; else echo gui=no; fi
    ;;
  status)
    home="$HOME/$2" dir="$(under_home "$3")"
    printf "version:  %s\n" "$(readlink "$home/current" 2>/dev/null || echo "no runner files at $home/current")"
    if [ -x "$dir/svc.sh" ]; then
      echo "service:"
      (cd "$dir" && ./svc.sh status 2>&1 || true) | sed "s/^/  /"
    else
      printf "service:  no runner in %s\n" "$dir"
    fi
    if in_gui_session "$dir"; then
      echo "GUI:      the service runs in the logged-in screen session"
    else
      echo "GUI:      the service is not running in the logged-in screen session"
    fi
    echo "disk:"
    df -h / 2>&1 | sed "s/^/  /" || true
    store="$HOME/Library/pnpm/store"
    if command -v pnpm >/dev/null 2>&1; then store="$(pnpm store path 2>/dev/null || echo "$store")"; fi
    echo "caches:"
    for pair in "pnpm store|$store" "CocoaPods|$HOME/Library/Caches/CocoaPods" "DerivedData|$HOME/Library/Developer/Xcode/DerivedData"; do
      path="${pair#*|}"
      size=0
      if [ -e "$path" ]; then size="$(du -sh "$path" 2>/dev/null | cut -f1 || true)"; fi
      printf "  %-12s %s\n" "${pair%%|*}" "${size:-0}"
    done
    log="$(ls -t "$dir/_diag"/Runner_*.log 2>/dev/null | head -n 1 || true)"
    if [ -n "$log" ]; then
      printf "log:      %s\n" "$log"
      tail -n 5 "$log" | sed "s/^/  /" || true
    else
      echo "log:      no Runner_*.log in $dir/_diag"
    fi
    ;;
esac'

# remote ACTION [ARGUMENT...] - run remote_script on the Mac with these arguments.
remote() {
  local words="" argument
  for argument in "$@"; do words+=" $(printf '%q' "$argument")"; done
  # shellcheck disable=SC2029 # the arguments are quoted here to expand there
  ssh "$host" "bash -s --$words" <<<"$remote_script"
}

# The runner directory as a word for a command the Mac's login shell reads:
# its home spelled "$HOME", so it expands there, not here.
runner_dir_word() {
  # shellcheck disable=SC2016 # "$HOME" is for the Mac's shell
  case "$runner_dir" in
    /*) printf '%q\n' "$runner_dir" ;;
    *) printf '"$HOME"/%q\n' "$runner_dir" ;;
  esac
}

# mint_token KIND - a registration or removal token from GitHub, on stdout only.
# Called through $(...), so a failure returns and the caller dies.
mint_token() {
  local kind="$1" token
  token="$(gh api -X POST "$api/actions/runners/$kind" --jq .token)" || return 1
  [ -n "$token" ] && [ "$token" != null ] || return 1
  printf '%s\n' "$token"
}
token_permission() {
  if [ -n "$repository" ]; then
    printf 'admin rights on the repository %s/%s\n' "$owner" "$repository"
  else
    printf 'an owner of the organisation %s\n' "$owner"
  fi
}

require_gh_login() {
  gh auth status >/dev/null 2>&1 || die "gh is not logged in to GitHub; run gh auth login, then re-run"
}

if [ "$mode" = status ]; then
  require_cmd ssh
  remote status "$runner_home" "$runner_dir" || die "could not read the runner's state on $host over ssh"
  exit 0
fi

if [ "$mode" = remove ]; then
  require_cmd ssh gh
  require_gh_login
  removal_token="$(mint_token remove-token)" ||
    die "could not mint a removal token for $url; it needs $(token_permission)"
  dir_word="$(runner_dir_word)"
  # The token is visible in the Mac's process list while config.sh runs, as it
  # is whenever config.sh is given one; it is single-use and lasts an hour.
  status=0
  ssh -t "$host" "cd $dir_word && { ./svc.sh stop || true; ./svc.sh uninstall || true; ./config.sh remove --token $(printf '%q' "$removal_token"); }" || status=$?
  if [ "$status" != 0 ]; then
    printf '::error::removing the runner on %s failed above (exit %s)\n' "$host" "$status" >&2
    exit "$status"
  fi
  printf 'Removed the runner from %s and its service from %s.\n' "$url" "$host"
  printf 'The runner files (~/%s) and the toolchain stay on the Mac.\n' "$runner_home"
  exit 0
fi

# Setup.
require_cmd ssh scp tar gh
payload_root="$(cd "$here/.." && pwd -P)"

# payload_version - the name of the version directory on the Mac: the version
# in package.json when this runs from the installed package, which has one
# beside runner/; in a checkout, `git describe --always --dirty`. Called
# through $(...), so a failure returns and the caller dies.
payload_version() {
  local version
  if [ -f "$payload_root/package.json" ]; then
    version="$(sed -nE 's/^  "version": *"([^"]+)".*/\1/p' "$payload_root/package.json")" || return 1
  else
    version="$(git -C "$payload_root" describe --always --dirty 2>/dev/null)" || return 1
  fi
  [[ "$version" =~ ^[A-Za-z0-9][A-Za-z0-9._+-]*$ ]] || return 1
  printf '%s\n' "$version"
}
if [ -f "$payload_root/package.json" ]; then
  version="$(payload_version)" || die "no version in $payload_root/package.json to name the runner files by"
else
  require_cmd git
  version="$(payload_version)" ||
    die "git describe could not name a version for $payload_root; run this from a git checkout, or from the app-tooling package"
  log "shipping the runner files in $payload_root as they are on disk, uncommitted changes included"
fi
require_gh_login

work="$(mktemp -d)" || die "could not create a temporary directory"
trap 'rm -rf "$work"' EXIT

group "Ship the runner files"
# COPYFILE_DISABLE keeps macOS tar from adding a ._ file of extended
# attributes beside each file.
env COPYFILE_DISABLE=1 tar -czf "$work/runner.tar.gz" -C "$payload_root" runner lib setup ||
  die "could not pack runner/, lib/ and setup/ of $payload_root"
scp -q "$work/runner.tar.gz" "$host:$runner_home.tar.gz" || die "could not copy the runner files to $host"
remote ship "$runner_home" "$version" || die "could not unpack the runner files into ~/$runner_home/$version on $host"
endgroup
printf 'Shipped %s to %s:~/%s/%s\n' "$version" "$host" "$runner_home" "$version"

configured="$(remote configured "$runner_dir")" || die "could not ask $host whether the runner is registered"
assignments=("RUNNER_URL=$(printf '%q' "$url")")
if [ "$configured" != yes ]; then
  registration_token="$(mint_token registration-token)" ||
    die "could not mint a registration token for $url; it needs $(token_permission)"
  assignments+=("RUNNER_REGISTRATION_TOKEN=$(printf '%q' "$registration_token")")
fi
[ -z "$name" ] || assignments+=("RUNNER_NAME=$(printf '%q' "$name")")
[ -z "$labels" ] || assignments+=("RUNNER_LABELS=$(printf '%q' "$labels")")
[ -z "$runner_group" ] || assignments+=("RUNNER_GROUP=$(printf '%q' "$runner_group")")
if [ -n "${RUNNER_DIR:-}" ]; then
  dir_word="$(runner_dir_word)"
  assignments+=("RUNNER_DIR=$dir_word")
fi
yes_flag=""
[ "$yes" != 1 ] || yes_flag=" --yes"

group "Set up the runner on $host"
# ssh -t gives host-setup.sh a terminal, so its questions reach you. The
# registration token is briefly visible in the Mac's process list, as it is
# for config.sh anyway; it is single-use and lasts an hour.
status=0
ssh -t "$host" "cd \"\$HOME\"/$(printf '%q' "$runner_home/current") && env ${assignments[*]} bash runner/host-setup.sh$yes_flag" ||
  status=$?
endgroup
if [ "$status" != 0 ]; then
  printf '::error::the setup on %s failed above (exit %s)\n' "$host" "$status" >&2
  exit "$status"
fi
remote prune "$runner_home" "$kept_versions" ||
  warn "could not delete the runner files older than the newest $kept_versions versions in ~/$runner_home on $host"

group "Verify the runner"
facts="$(remote facts "$runner_dir")" || die "could not read the runner's service and name on $host"
service="$(printf '%s\n' "$facts" | sed -n 's/^service=//p')"
runner_name="$(printf '%s\n' "$facts" | sed -n 's/^runner=//p')"
gui="$(printf '%s\n' "$facts" | sed -n 's/^gui=//p')"
[ -n "$runner_name" ] || die "no agentName in $runner_dir/.runner on $host; host-setup.sh did not register the runner"
if [ "$gui" != yes ]; then
  warn "the runner service${service:+ ($service)} is not running in the logged-in screen session on $host, where the simulator works"
  printf '  Reboot the Mac: automatic login starts the service in that session. Or log in\n'
  printf '  at its screen and run from Terminal: cd ~/%s && ./svc.sh stop && ./svc.sh start\n' "$runner_dir"
fi

runner_status="not found" runner_labels="${labels:-macos-runner}"
# runner_online - whether GitHub lists runner_name as online; it records the
# status and labels it saw for the summary.
runner_online() {
  local listing line
  listing="$(gh api --paginate "$api/actions/runners" \
    --jq '.runners[] | [.name, .status, ([.labels[].name] | join(","))] | @tsv')" || return 1
  line="$(printf '%s\n' "$listing" | awk -F '\t' -v name="$runner_name" '$1 == name { print; exit }')"
  [ -n "$line" ] || return 1
  runner_status="$(printf '%s\n' "$line" | cut -f2)"
  runner_labels="$(printf '%s\n' "$line" | cut -f3)"
  [ "$runner_status" = online ]
}
online=0
if wait_until "$wait_seconds" 5 runner_online; then online=1; fi
endgroup

cat <<EOF

host     $host
runner   $runner_name
labels   $runner_labels
status   $runner_status
version  $version
EOF
if [ "$online" != 1 ]; then
  warn "$runner_name is not online on $url after ${wait_seconds}s; look at ~/Library/Logs/${service:-<service name>}/ on $host"
  exit 1
fi
