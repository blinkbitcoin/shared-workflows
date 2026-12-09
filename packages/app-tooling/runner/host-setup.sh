#!/usr/bin/env bash
# Turn a dedicated Apple Silicon Mac into a self-hosted GitHub Actions runner
# for iOS simulator E2E, running directly on the Mac (no virtual machines).
# remote-setup.sh (the app-tooling package's setup-macos-runner) ships it to the
# Mac with runner/, lib/ and setup/ beside it and runs it there; on the Mac
# itself, run it from such a tree (a checkout's scripts/ is one), as the user
# the runner will run as, logged in at the Mac's own screen:
#
#   RUNNER_URL=https://github.com/<organisation> \
#   RUNNER_REGISTRATION_TOKEN=<token> \
#     bash scripts/runner/host-setup.sh [--yes]
#
# Idempotent: every step checks before it changes anything, so a second run on
# a ready Mac prints only "ok" lines. Without --yes each change is asked about
# first; with it, the changes are made without asking. Automatic login is only
# ever checked, never changed, because setting it needs the user's password.
#
# Inputs, from the environment:
#   RUNNER_URL                 the organisation or repository URL (required)
#   RUNNER_REGISTRATION_TOKEN  needed only while the runner is not configured;
#                              read from the environment, never written anywhere
#   RUNNER_NAME                default: hostname -s
#   RUNNER_LABELS              default: macos-runner (comma-separated for more)
#   RUNNER_GROUP               optional: an organisation's runner group
#   RUNNER_DIR                 default: $HOME/actions-runner
#   RUNNER_MIN_FREE_GB         default: 60, the free disk the job-started hook
#                              demands before every job
#   RUNNER_PNPM_STORE_CAP_GB, RUNNER_COCOAPODS_CAP_GB, RUNNER_DERIVED_DATA_CAP_GB
#                              defaults: 20, 10 and 30, the sizes past which the
#                              job hooks empty the cache they name
# For the tests: HOST_SETUP_SCRIPTS, the directory holding toolchain.sh and
# ios.sh (default: scripts/setup beside this script).
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd -P)"
# shellcheck source=scripts/lib/common.sh
. "$here/../lib/common.sh"
# Sourced second: its die, warn, step, ok, info and consent are the ones used
# below, so the output reads like the other machine setup scripts.
# shellcheck source=scripts/setup/lib.sh
. "$here/../setup/lib.sh"

for arg in "$@"; do
  case "$arg" in
    --yes | -y) SETUP_YES=1 ;;
    *) die "unknown argument: $arg (known: --yes)" ;;
  esac
done
export SETUP_YES="${SETUP_YES:-0}"

require_env RUNNER_URL:"the organisation or repository URL, such as https://github.com/<organisation>"
RUNNER_DIR="${RUNNER_DIR:-$HOME/actions-runner}"
RUNNER_LABELS="${RUNNER_LABELS:-macos-runner}"
RUNNER_GROUP="${RUNNER_GROUP:-}"
RUNNER_MIN_FREE_GB="${RUNNER_MIN_FREE_GB:-60}"
RUNNER_PNPM_STORE_CAP_GB="${RUNNER_PNPM_STORE_CAP_GB:-20}"
RUNNER_COCOAPODS_CAP_GB="${RUNNER_COCOAPODS_CAP_GB:-10}"
RUNNER_DERIVED_DATA_CAP_GB="${RUNNER_DERIVED_DATA_CAP_GB:-30}"
require_uint RUNNER_MIN_FREE_GB RUNNER_PNPM_STORE_CAP_GB RUNNER_COCOAPODS_CAP_GB RUNNER_DERIVED_DATA_CAP_GB
if [ -z "${RUNNER_NAME:-}" ]; then
  RUNNER_NAME="$(hostname -s)"
fi
setup_scripts="${HOST_SETUP_SCRIPTS:-$here/../setup}"
first_setup_free_gb=150
# Set when a hook or .env changes, so a running service is restarted to read them.
runner_changed=0

# free_gb PATH: whole gigabytes free on the volume holding PATH.
free_gb() {
  local kilobytes
  kilobytes="$(df -k "$1" | awk 'NR == 2 { print $4 }')" || return 1
  case "$kilobytes" in '' | *[!0-9]*) return 1 ;; esac
  printf '%s\n' "$((kilobytes / 1048576))"
}

# write_if_changed FILE MODE [CONTENT]: FILE gets CONTENT (stdin when there is
# no third argument), unless it already holds exactly that. Prints an ok line
# either way; sets runner_changed when it wrote. Never call it at the end of a
# pipeline: that runs it in a subshell, and runner_changed would be lost.
write_if_changed() {
  local file="$1" mode="$2" staging
  staging="$(mktemp)" || die "could not create a temporary file for $file"
  if [ "$#" -ge 3 ]; then printf '%s' "$3" >"$staging"; else cat >"$staging"; fi
  if cmp -s "$staging" "$file"; then
    rm -f "$staging"
    ok "$file"
    return 0
  fi
  mkdir -p "$(dirname "$file")"
  chmod "$mode" "$staging"
  mv -f "$staging" "$file"
  runner_changed=1
  ok "wrote $file"
}

configured=0
[ ! -f "$RUNNER_DIR/.runner" ] || configured=1

step "Apple Silicon and disk"
architecture="$(uname -m)"
[ "$architecture" = arm64 ] || die "this Mac is $architecture; the runner needs Apple Silicon (arm64)"
free="$(free_gb /)" || die "could not read the free disk space on / from df"
if [ "$configured" = 0 ] && [ "$free" -lt "$first_setup_free_gb" ]; then
  die "only $free GB free on /; a new runner needs at least $first_setup_free_gb GB (Xcode, simulator runtimes, builds)"
fi
ok "arm64, $free GB free on /"

step "automatic login and a GUI session"
user="$(id -un)"
login_user="$(defaults read /Library/Preferences/com.apple.loginwindow autoLoginUser 2>/dev/null || true)"
if [ "$login_user" != "$user" ]; then
  printf '  the simulator needs a logged-in GUI session after every restart. Set it in\n'
  printf '  System Settings > Users and Groups > Automatically log in as: %s\n' "$user"
  printf '  (with FileVault off, or the Mac waits at the login window), then re-run.\n'
  die "automatic login is not set to $user${login_user:+ (it is $login_user)}"
fi
if ! launchctl print "gui/$(id -u)" >/dev/null 2>&1; then
  printf '  the runner service is a LaunchAgent, which needs %s logged in at the\n' "$user"
  printf '  Mac'\''s screen. Log in there (System Settings > Users and Groups >\n'
  printf '  Automatically log in as does it after a restart), then re-run.\n'
  die "$user has no GUI session"
fi
ok "$user logs in automatically and has a GUI session"

# power_ready: system sleep, disk sleep and display sleep all off.
power_ready() {
  local settings pair key want
  settings="$(pmset -g)" || return 1
  for pair in sleep:0 disksleep:0 displaysleep:0; do
    key="${pair%%:*}"
    want="${pair##*:}"
    [ "$(printf '%s\n' "$settings" | awk -v k="$key" '$1 == k { print $2; exit }')" = "$want" ] || return 1
  done
}
step "keep the Mac awake"
if power_ready; then
  ok "sleep, disk sleep and display sleep are off"
else
  consent "Turn off sleep, disk sleep and display sleep (sudo pmset)"
  sudo pmset -a sleep 0 disksleep 0 displaysleep 0
  ok "sleep, disk sleep and display sleep turned off"
fi

software_update=/Library/Preferences/com.apple.SoftwareUpdate
update_keys="AutomaticCheckEnabled AutomaticDownload AutomaticallyInstallMacOSUpdates"
# updates_off: every automatic software update key reads false (0).
updates_off() {
  local key
  for key in $update_keys; do
    [ "$(defaults read "$software_update" "$key" 2>/dev/null || true)" = 0 ] || return 1
  done
}
step "automatic macOS updates"
if updates_off; then
  ok "automatic macOS updates are off"
else
  consent "Turn off automatic macOS updates (sudo softwareupdate, sudo defaults write)"
  sudo softwareupdate --schedule off >/dev/null
  for key in $update_keys; do
    sudo defaults write "$software_update" "$key" -bool false
  done
  ok "automatic macOS updates turned off"
fi

# toolchain.sh and ios.sh set up an app's root: they read its .mise.toml, and
# toolchain.sh ends with the app's `make install`. The runner has no app, so
# it gets a directory of its own, with the node, pnpm and Ruby pins of
# lib/versions.sh (the same as this repository's .mise.toml, which the runner
# payload does not carry) and an install target with nothing to install.
step "toolchain and Xcode"
toolchain="$RUNNER_DIR/toolchain"
write_if_changed "$toolchain/.mise.toml" 644 \
  "$(printf '# Written by scripts/runner/host-setup.sh from the pins of lib/versions.sh.\n[tools]\nnode = "%s"\npnpm = "%s"\nruby = "%s"' \
    "$RUNNER_NODE_VERSION" "$RUNNER_PNPM_VERSION" "$RUNNER_RUBY_VERSION")"$'\n'
# shellcheck disable=SC2016  # a comment in the Makefile, not an expansion
write_if_changed "$toolchain/Makefile" 644 \
  "$(printf '# Written by scripts/runner/host-setup.sh: toolchain.sh runs `make install`\n# when there is one, and the runner has no dependencies of its own.\ninstall:\n\t@true')"$'\n'
yes_flag=()
[ "$SETUP_YES" != 1 ] || yes_flag=(--yes)
group "Install the toolchain and check Xcode"
(cd "$toolchain" && bash "$setup_scripts/toolchain.sh" "${yes_flag[@]+"${yes_flag[@]}"}") ||
  die "toolchain.sh failed; fix what it named and re-run"
(cd "$toolchain" && bash "$setup_scripts/ios.sh" "${yes_flag[@]+"${yes_flag[@]}"}") ||
  die "ios.sh failed; fix what it named and re-run"
endgroup

# version_newer A B: A is a later dotted version than B.
version_newer() {
  local IFS=. index
  local -a a b
  read -r -a a <<<"$1"
  read -r -a b <<<"$2"
  for index in 0 1 2; do
    [ "${a[index]:-0}" -eq "${b[index]:-0}" ] 2>/dev/null && continue
    [ "${a[index]:-0}" -gt "${b[index]:-0}" ] 2>/dev/null
    return
  done
  return 1
}
step "GitHub Actions runner $ACTIONS_RUNNER_VERSION"
installed=""
if [ -x "$RUNNER_DIR/bin/Runner.Listener" ]; then
  installed="$("$RUNNER_DIR/bin/Runner.Listener" --version 2>/dev/null || true)"
fi
if [ "$installed" = "$ACTIONS_RUNNER_VERSION" ]; then
  ok "runner $installed in $RUNNER_DIR"
elif [ "$configured" = 1 ] && [ -n "$installed" ] && version_newer "$installed" "$ACTIONS_RUNNER_VERSION"; then
  # A configured runner updates itself when GitHub releases a new one.
  ok "runner $installed in $RUNNER_DIR (updated itself past the pinned $ACTIONS_RUNNER_VERSION)"
elif [ "$configured" = 1 ]; then
  printf '  a configured runner is never replaced here. To move it to %s:\n\n' "$ACTIONS_RUNNER_VERSION"
  printf '    cd %s && ./svc.sh stop && ./svc.sh uninstall\n' "$RUNNER_DIR"
  printf '    ./config.sh remove --token <a removal token from the Runners page>\n\n'
  printf '  then re-run this script with a new RUNNER_REGISTRATION_TOKEN.\n'
  die "the configured runner is ${installed:-of an unknown version}, not the pinned $ACTIONS_RUNNER_VERSION"
else
  consent "Download the GitHub Actions runner $ACTIONS_RUNNER_VERSION into $RUNNER_DIR"
  group "Install the GitHub Actions runner $ACTIONS_RUNNER_VERSION"
  download="$(mktemp -d)" || die "could not create a temporary directory for the runner download"
  trap 'rm -rf "$download"' EXIT
  archive="actions-runner-osx-arm64-$ACTIONS_RUNNER_VERSION.tar.gz"
  url="https://github.com/actions/runner/releases/download/v$ACTIONS_RUNNER_VERSION/$archive"
  retry 3 curl -fsSL -o "$download/$archive" "$url" || die "could not download $url"
  sha_ok 256 "$ACTIONS_RUNNER_SHA256" "$download/$archive" ||
    die "refusing an unverified runner download: $archive does not match ACTIONS_RUNNER_SHA256"
  mkdir -p "$RUNNER_DIR"
  tar -xzf "$download/$archive" -C "$RUNNER_DIR" || die "could not unpack $archive into $RUNNER_DIR"
  endgroup
  ok "runner $ACTIONS_RUNNER_VERSION in $RUNNER_DIR"
fi

# The hook and the one library it sources are copied in the repository's own
# layout (runner/ beside lib/), so the hook works wherever this copy is, or
# after it is gone. The runner calls a hook with no arguments, so each
# phase has a two-line wrapper that names it.
step "job hooks"
hooks="$RUNNER_DIR/hooks"
write_if_changed "$hooks/runner/job-cleanup.sh" 755 <"$here/job-cleanup.sh"
write_if_changed "$hooks/lib/common.sh" 644 <"$here/../lib/common.sh"
for phase in started completed; do
  # shellcheck disable=SC2016  # expanded by the wrapper when the runner runs it
  write_if_changed "$hooks/job-$phase.sh" 755 \
    "$(printf '#!/usr/bin/env bash\nexec bash "$(dirname "$0")/runner/job-cleanup.sh" %s' "$phase")"$'\n'
done

# set_env_line KEY VALUE: KEY=VALUE in the runner's .env, replacing an
# existing KEY line and keeping every other one.
set_env_line() {
  local file="$RUNNER_DIR/.env" key="$1" value="$2"
  if grep -qxF "$key=$value" "$file" 2>/dev/null; then
    ok "$key in .env"
    return 0
  fi
  local kept
  kept="$(grep -v "^$key=" "$file" 2>/dev/null || true)"
  write_if_changed "$file" 644 "${kept:+$kept$'\n'}$key=$value"$'\n' >/dev/null
  ok "set $key in .env"
}
set_env_line ACTIONS_RUNNER_HOOK_JOB_STARTED "$hooks/job-started.sh"
set_env_line ACTIONS_RUNNER_HOOK_JOB_COMPLETED "$hooks/job-completed.sh"
set_env_line RUNNER_MIN_FREE_GB "$RUNNER_MIN_FREE_GB"
set_env_line RUNNER_PNPM_STORE_CAP_GB "$RUNNER_PNPM_STORE_CAP_GB"
set_env_line RUNNER_COCOAPODS_CAP_GB "$RUNNER_COCOAPODS_CAP_GB"
set_env_line RUNNER_DERIVED_DATA_CAP_GB "$RUNNER_DERIVED_DATA_CAP_GB"

step "registration"
if [ "$configured" = 1 ]; then
  ok "configured ($RUNNER_DIR/.runner); RUNNER_NAME, RUNNER_LABELS and RUNNER_GROUP apply only at registration"
else
  require_env RUNNER_REGISTRATION_TOKEN:"from the Runners page of the organisation's or repository's Settings > Actions, or gh api -X POST orgs/<organisation>/actions/runners/registration-token --jq .token"
  group_flag=()
  [ -z "$RUNNER_GROUP" ] || group_flag=(--runnergroup "$RUNNER_GROUP")
  # config.sh takes the token as an argument, so it shows in the process list
  # for as long as config.sh runs. It is a registration token: it lasts an
  # hour and is spent once the runner is registered, and nothing here writes it.
  (cd "$RUNNER_DIR" && ./config.sh --unattended --url "$RUNNER_URL" --token "$RUNNER_REGISTRATION_TOKEN" \
    --name "$RUNNER_NAME" --labels "$RUNNER_LABELS" "${group_flag[@]+"${group_flag[@]}"}" --work _work --replace) ||
    die "config.sh could not register the runner with $RUNNER_URL (an expired token is the usual cause: tokens last an hour)"
  ok "registered $RUNNER_NAME with $RUNNER_URL"
fi

step "service"
# A login shell's PATH, so jobs see Homebrew; mise's shims in front of it.
login_path="$(zsh -lc 'printf %s "$PATH"')" || die "a login zsh could not print its PATH"
[ -n "$login_path" ] || die "a login zsh printed an empty PATH"
shims="${MISE_DATA_DIR:-$HOME/.local/share/mise}/shims"
case ":$login_path:" in
  *":$shims:"*) ;;
  *) login_path="$shims:$login_path" ;;
esac
write_if_changed "$RUNNER_DIR/.path" 644 "$login_path"

service_status() { (cd "$RUNNER_DIR" && ./svc.sh status 2>&1) || true; }
status="$(service_status)"
case "$status" in
  *"not installed"*)
    (cd "$RUNNER_DIR" && ./svc.sh install) || die "svc.sh install failed"
    ok "installed the service"
    status="$(service_status)"
    ;;
  *) ok "the service is installed" ;;
esac
case "$status" in
  *Started*)
    if [ "$runner_changed" = 1 ]; then
      (cd "$RUNNER_DIR" && ./svc.sh stop && ./svc.sh start) || die "could not restart the service to read the new settings"
      ok "restarted the service to read the new settings"
    else
      ok "the service is running"
    fi
    ;;
  *)
    (cd "$RUNNER_DIR" && ./svc.sh start) || die "svc.sh start failed"
    ok "started the service"
    ;;
esac

free="$(free_gb /)" || die "could not read the free disk space on / from df"
running="stopped"
case "$(service_status)" in *Started*) running="running" ;; esac
cat <<EOF

The runner is ready.
  name     $RUNNER_NAME
  labels   $RUNNER_LABELS
  service  $running
  free     $free GB on /
EOF
