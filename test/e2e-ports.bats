#!/usr/bin/env bats
# Every assertion ends in `|| fail "..."` - see test_helper.bash.
#
# scripts/lib/e2e-ports.sh: the E2E ports as a base plus the runner's
# WORKFLOWS_PORT_OFFSET, applied once.
load test_helper

setup() {
  unset WORKFLOWS_METRO_PORT WORKFLOWS_MOCK_API_PORT WORKFLOWS_PORT_OFFSET WORKFLOWS_PORTS_RESOLVED
}

# ports_env COMMANDS - runs COMMANDS in a fresh bash that has sourced common.sh
# and this library, under the options every caller sets.
ports_env() {
  run bash -c 'set -euo pipefail; source "$1/scripts/lib/common.sh"; source "$1/scripts/lib/e2e-ports.sh"; eval "$2"' _ "$REPO_ROOT" "$1"
}

PRINT='printf "%s|%s|%s\n" "$WORKFLOWS_METRO_PORT" "$WORKFLOWS_MOCK_API_PORT" "$WORKFLOWS_PORTS_RESOLVED"'

@test "offset 0, or none, leaves the default and the set ports as they are" {
  ports_env "workflows_resolve_ports; $PRINT"
  [ "$status" -eq 0 ] || fail "status $status: $output"
  [ "$output" = "8081|8082|1" ] || fail "got '$output'"
  WORKFLOWS_PORT_OFFSET=0 WORKFLOWS_METRO_PORT=9091 WORKFLOWS_MOCK_API_PORT=9092 ports_env "workflows_resolve_ports; $PRINT"
  [ "$status" -eq 0 ] || fail "status $status: $output"
  [ "$output" = "9091|9092|1" ] || fail "got '$output'"
}

@test "the offset is added to both ports once, however often they are resolved or the library sourced" {
  WORKFLOWS_PORT_OFFSET=200 ports_env "workflows_resolve_ports; workflows_resolve_ports
    source \"$REPO_ROOT/scripts/lib/e2e-ports.sh\"; workflows_resolve_ports
    bash -c 'source \"$REPO_ROOT/scripts/lib/common.sh\"; source \"$REPO_ROOT/scripts/lib/e2e-ports.sh\"; workflows_resolve_ports; $PRINT'"
  [ "$status" -eq 0 ] || fail "status $status: $output"
  [ "$output" = "8281|8282|1" ] || fail "the offset was not applied exactly once: '$output'"
  WORKFLOWS_PORT_OFFSET=100 WORKFLOWS_MOCK_API_PORT=9000 ports_env "workflows_resolve_ports; $PRINT"
  [ "$output" = "8181|9100|1" ] || fail "the offset was not added to the set mock API port: '$output'"
}

@test "an empty mock API port stays empty with an offset" {
  WORKFLOWS_PORT_OFFSET=100 WORKFLOWS_MOCK_API_PORT="" ports_env "workflows_resolve_ports; $PRINT"
  [ "$status" -eq 0 ] || fail "status $status: $output"
  [ "$output" = "8181||1" ] || fail "got '$output'"
}

@test "an offset that is not a whole number dies with the fix" {
  for bad in -100 abc 1.5 ' 100' ''; do
    WORKFLOWS_PORT_OFFSET="$bad" ports_env 'workflows_resolve_ports; echo resolved'
    if [ -z "$bad" ]; then
      # Empty means unset: offset 0.
      [ "$status" -eq 0 ] || fail "an empty offset was refused: $output"
      continue
    fi
    [ "$status" -eq 1 ] || fail "offset '$bad' exited $status: $output"
    contains "$output" "WORKFLOWS_PORT_OFFSET must be a whole number (got '$bad')" || fail "offset '$bad': $output"
    contains "$output" "Fix: WORKFLOWS_PORT_OFFSET comes from a self-hosted runner's .env" || fail "offset '$bad': $output"
    ! contains "$output" resolved || fail "offset '$bad' carried on: $output"
  done
}

@test "a base port that is not a number, or a port past 65535, dies" {
  WORKFLOWS_METRO_PORT=80a1 ports_env workflows_resolve_ports
  [ "$status" -eq 1 ] || fail "status $status: $output"
  contains "$output" "WORKFLOWS_METRO_PORT must be a port number (got '80a1')" || fail "output: $output"
  WORKFLOWS_MOCK_API_PORT=http ports_env workflows_resolve_ports
  [ "$status" -eq 1 ] || fail "status $status: $output"
  contains "$output" "WORKFLOWS_MOCK_API_PORT must be a port number or empty (got 'http')" || fail "output: $output"
  contains "$output" "Fix: set test-e2e.yml's mock-api-port input" || fail "output: $output"
  WORKFLOWS_PORT_OFFSET=60000 ports_env workflows_resolve_ports
  [ "$status" -eq 1 ] || fail "status $status: $output"
  contains "$output" "WORKFLOWS_PORT_OFFSET 60000 takes a port past 65535 (Metro 68081, mock API 68082)" || fail "output: $output"
  WORKFLOWS_PORT_OFFSET=60000 WORKFLOWS_METRO_PORT=1000 WORKFLOWS_MOCK_API_PORT=6000 ports_env workflows_resolve_ports
  [ "$status" -eq 1 ] || fail "a mock API port past 65535 was let through: $output"
  contains "$output" "mock API 66000" || fail "output: $output"
}

# The arguments the ports reach the app by, built once for app-launch.sh and
# maestro-suite.sh, and for scripts/self/test-launch-arguments.sh, which proves
# them on a real simulator.
@test "the iOS launch arguments: the mock API port when on, Metro's always, RCT_jsLocation when asked" {
  local print='printf "<%s>" "${launch_arguments[@]}"'
  WORKFLOWS_PORT_OFFSET=100 ports_env "workflows_resolve_ports; workflows_ios_launch_arguments; $print"
  [ "$status" -eq 0 ] || fail "status $status: $output"
  [ "$output" = "<-WORKFLOWS_MOCK_API_PORT><8182><-WORKFLOWS_METRO_PORT><8181>" ] || fail "got '$output'"
  WORKFLOWS_PORT_OFFSET=100 ports_env "workflows_resolve_ports; workflows_ios_launch_arguments true; $print"
  [ "$output" = "<-WORKFLOWS_MOCK_API_PORT><8182><-WORKFLOWS_METRO_PORT><8181><-RCT_jsLocation><localhost:8181>" ] || fail "got '$output'"
  WORKFLOWS_MOCK_API_PORT='' ports_env "workflows_resolve_ports; workflows_ios_launch_arguments false; $print"
  [ "$output" = "<-WORKFLOWS_METRO_PORT><8081>" ] || fail "the mock API off still passed a port: '$output'"
}

@test "the Maestro variables: both ports, the mock API's empty when it is off" {
  local print='printf "<%s>" "${maestro_port_arguments[@]}"'
  WORKFLOWS_PORT_OFFSET=100 ports_env "workflows_resolve_ports; workflows_maestro_port_arguments; $print"
  [ "$status" -eq 0 ] || fail "status $status: $output"
  [ "$output" = "<-e><WORKFLOWS_MOCK_API_PORT=8182><-e><WORKFLOWS_METRO_PORT=8181>" ] || fail "got '$output'"
  WORKFLOWS_MOCK_API_PORT='' ports_env "workflows_resolve_ports; workflows_maestro_port_arguments; $print"
  [ "$output" = "<-e><WORKFLOWS_MOCK_API_PORT=><-e><WORKFLOWS_METRO_PORT=8081>" ] || fail "got '$output'"
}
