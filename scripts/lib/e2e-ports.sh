#!/usr/bin/env bash
# The ports an E2E job's host-side services listen on. Part of the env
# contract scripts/lib/e2e-env.sh assembles (through e2e-metro.sh). Source it
# after common.sh.
#
# Each port is a base plus WORKFLOWS_PORT_OFFSET. The bases are
# WORKFLOWS_METRO_PORT (default 8081) and WORKFLOWS_MOCK_API_PORT (default 8082,
# empty turns the mock API off), which test-e2e.yml sets at job level from its
# inputs. The offset, a whole number defaulting to 0, comes from a self-hosted
# runner's own .env (scripts/runner/adapters/host.sh gives runner i 100 * (i - 1)),
# and no workflow sets it, so job-level env never overrides it: several runners
# on one Mac, whose simulators share its network, each get their own ports.
# Nothing bakes a port into the app: the app is told them when it is launched
# (scripts/e2e/app-launch.sh, scripts/e2e/maestro-suite.sh), because the build
# and the test job can run on different runners.
# shellcheck shell=bash

# workflows_resolve_ports - add WORKFLOWS_PORT_OFFSET to WORKFLOWS_METRO_PORT
# and WORKFLOWS_MOCK_API_PORT (an empty mock API port stays empty) and export
# both. Once per job step: the result is exported with the marker
# WORKFLOWS_PORTS_RESOLVED=1, so sourcing this again in the same process, or in
# a script that process runs, keeps the resolved ports instead of adding the
# offset a second time. Nothing publishes the marker or the ports to
# $GITHUB_ENV, so every step starts again from the job's bases. Dies on an
# offset or base that is not a whole number, or a port past 65535.
workflows_resolve_ports() {
  [ -z "${WORKFLOWS_PORTS_RESOLVED:-}" ] || return 0
  local offset="${WORKFLOWS_PORT_OFFSET:-0}" metro="${WORKFLOWS_METRO_PORT:-8081}" mock="${WORKFLOWS_MOCK_API_PORT-8082}"
  case "$offset" in
    '' | *[!0-9]*)
      die_fix "WORKFLOWS_PORT_OFFSET must be a whole number (got '$offset')" \
        "WORKFLOWS_PORT_OFFSET comes from a self-hosted runner's .env, which scripts/runner/adapters/host.sh writes as 100 * (i - 1) for runner i; rerun the runner setup, or remove the line to use offset 0" \
        "running-beside-other-jobs-on-a-self-hosted-mac"
      ;;
  esac
  case "$metro" in
    *[!0-9]*) die "WORKFLOWS_METRO_PORT must be a port number (got '$metro')" ;;
  esac
  case "$mock" in
    *[!0-9]*) die_fix "WORKFLOWS_MOCK_API_PORT must be a port number or empty (got '$mock')" \
      "set test-e2e.yml's mock-api-port input to a port number, or to '' to turn the mock API off" \
      "test-e2eyml"
      ;;
  esac
  WORKFLOWS_METRO_PORT="$((10#$metro + 10#$offset))"
  [ -z "$mock" ] || mock="$((10#$mock + 10#$offset))"
  WORKFLOWS_MOCK_API_PORT="$mock"
  if [ "$WORKFLOWS_METRO_PORT" -gt 65535 ] || [ "${mock:-0}" -gt 65535 ]; then
    die "WORKFLOWS_PORT_OFFSET $offset takes a port past 65535 (Metro $WORKFLOWS_METRO_PORT, mock API ${mock:-none})"
  fi
  WORKFLOWS_PORTS_RESOLVED=1
  export WORKFLOWS_METRO_PORT WORKFLOWS_MOCK_API_PORT WORKFLOWS_PORTS_RESOLVED
}

# workflows_ios_launch_arguments [JS_LOCATION] - set the array
# `launch_arguments` to the ports as iOS launch arguments, for
# `xcrun simctl launch UDID APP_ID "${launch_arguments[@]}"`: each `-Key value`
# pair lands in the app's NSUserDefaults argument domain, which React Native's
# `Settings.get` reads. The mock API port only when the mock API is on; with
# JS_LOCATION `true` also `-RCT_jsLocation localhost:<Metro port>`, the
# packager address a debug app's RCTBundleURLProvider reads, bare or Expo. app-launch.sh
# launches with it, and scripts/self/test-launch-arguments.sh proves on a real
# simulator that the values reach the app.
workflows_ios_launch_arguments() {
  launch_arguments=()
  [ -z "$WORKFLOWS_MOCK_API_PORT" ] || launch_arguments+=(-WORKFLOWS_MOCK_API_PORT "$WORKFLOWS_MOCK_API_PORT")
  launch_arguments+=(-WORKFLOWS_METRO_PORT "$WORKFLOWS_METRO_PORT")
  [ "${1:-}" != true ] || launch_arguments+=(-RCT_jsLocation "localhost:$WORKFLOWS_METRO_PORT")
}

# workflows_maestro_port_arguments - set the array `maestro_port_arguments` to
# the ports as `maestro test` variables (`-e NAME=value`), which a flow forwards
# with `launchApp: { arguments: { WORKFLOWS_MOCK_API_PORT: ${WORKFLOWS_MOCK_API_PORT} } }`.
# The mock API port is passed empty when the mock API is off, never left out:
# Maestro renders a variable it was not given as the text `undefined`, so the
# guide's flow would launch the app with `-WORKFLOWS_MOCK_API_PORT undefined`,
# a port the app's `port ? ... : fallback` takes for a real one.
# scripts/self/test-launch-arguments.sh found that on a real simulator, and
# proves there that a flow's relaunch delivers both. maestro-suite.sh passes them.
workflows_maestro_port_arguments() {
  # shellcheck disable=SC2034 # the caller's array
  maestro_port_arguments=(
    -e "WORKFLOWS_MOCK_API_PORT=$WORKFLOWS_MOCK_API_PORT"
    -e "WORKFLOWS_METRO_PORT=$WORKFLOWS_METRO_PORT"
  )
}
