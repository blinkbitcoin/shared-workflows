#!/usr/bin/env bash
# at_exit for the plugin's scripts, which run where this repository's
# scripts/lib/common.sh is not. Source it; do not execute. The marked lines
# below are common.sh's own, and test/exit-trap.bats holds the two equal.
# shellcheck shell=bash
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
