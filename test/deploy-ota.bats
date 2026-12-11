#!/usr/bin/env bats
# deploy/ota: the self-hosted OTA server's Compose file, held to what the real
# server (xprem v3.2.8) reads, in simple mode. Docker is not run: the file is
# read with yq, and `docker compose config` validates it only where Docker is
# installed (it is not a pinned tool).
load test_helper

OTA_DIR="$REPO_ROOT/deploy/ota"
COMPOSE="$OTA_DIR/docker-compose.yml"
EXAMPLE="$OTA_DIR/.env.example"

# The secrets: each must come from .env through interpolation, never a value.
SECRETS="JWT_SECRET EXPO_ACCESS_TOKEN PUBLIC_EXPO_KEY_B64 PRIVATE_EXPO_KEY_B64"

@test "deploy-ota: the image is xprem, pinned by tag and digest" {
  require_cmd yq
  image="$(yq -r '.services.ota.image' "$COMPOSE")"
  [[ "$image" =~ ^ghcr\.io/mercuretechnologies/xprem:v[0-9]+\.[0-9]+\.[0-9]+@sha256:[0-9a-f]{64}$ ]] \
    || fail "the image is not pinned by tag and digest: $image"
}

@test "deploy-ota: the health check probes /hc, the path the server serves" {
  require_cmd yq
  probe="$(yq -r '.services.ota.healthcheck.test | join(" ")' "$COMPOSE")"
  [[ "$probe" == *"http://127.0.0.1:3000/hc" ]] || fail "the health check does not probe /hc: $probe"
}

@test "deploy-ota: no invented EOO_ variable is left in deploy/ota" {
  run grep -rn 'EOO_' "$OTA_DIR"
  [ "$status" -eq 1 ] || fail "deploy/ota still names an EOO_ variable: $output"
}

@test "deploy-ota: simple mode's required variables are set, and no DB_URL" {
  require_cmd yq
  for name in STORAGE_MODE BASE_URL JWT_SECRET EXPO_APP_ID EXPO_ACCESS_TOKEN \
    KEYS_STORAGE_TYPE PUBLIC_EXPO_KEY_B64 PRIVATE_EXPO_KEY_B64; do
    value="$(yq -r ".services.ota.environment.$name // \"\"" "$COMPOSE")"
    [ -n "$value" ] || fail "simple mode needs $name in the environment block"
  done
  [ "$(yq -r '.services.ota.environment.KEYS_STORAGE_TYPE' "$COMPOSE")" = "environment" ] \
    || fail "KEYS_STORAGE_TYPE must be environment, to read the *_KEY_B64 variables"
  [ "$(yq -r '.services.ota.environment.DB_URL // "unset"' "$COMPOSE")" = "unset" ] \
    || fail "DB_URL switches the server to database mode, which is not built"
}

@test "deploy-ota: no secret value is committed, in the Compose file or the example" {
  require_cmd yq
  for name in $SECRETS; do
    value="$(yq -r ".services.ota.environment.$name" "$COMPOSE")"
    [[ "$value" =~ ^\$\{$name:\?[^}]+\}$ ]] || fail "$name is not a required \${$name:?...} from .env: $value"
    line="$(grep -E "^$name=" "$EXAMPLE")" || fail ".env.example has no line for $name"
    # Empty, so the Compose file's :? guard refuses a server started from the
    # unedited example; a placeholder such as CHANGE_ME would pass it.
    [ "$line" = "$name=" ] || fail ".env.example carries a value for $name, which the :? guard would accept: $line"
  done
  run git -C "$REPO_ROOT" check-ignore -q deploy/ota/.env
  [ "$status" -eq 0 ] || fail "deploy/ota/.env is not gitignored"
}

@test "deploy-ota: every variable the Compose file interpolates is in .env.example" {
  names="$(grep -oE '\$\{[A-Z0-9_]+' "$COMPOSE" | cut -c3- | sort -u)"
  [ -n "$names" ] || fail "found no interpolated variable in $COMPOSE"
  for name in $names; do
    grep -qE "^$name=" "$EXAMPLE" || fail ".env.example has no line for $name"
  done
}

@test "deploy-ota: the one volume is the directory the server writes" {
  require_cmd yq
  volumes="$(yq -r '.services.ota.volumes | join(",")' "$COMPOSE")"
  [ "$volumes" = "ota-updates:/app/updates" ] || fail "expected only ota-updates:/app/updates, got: $volumes"
}

@test "deploy-ota: docker compose accepts the example filled in, and refuses it unedited" {
  command -v docker >/dev/null 2>&1 || skip "Docker is not installed"
  docker compose version >/dev/null 2>&1 || skip "the Compose plugin is not installed"
  local filled="$BATS_TEST_TMPDIR/filled.env" name
  sed -E 's/^([A-Z0-9_]+)=$/\1=filled-in/' "$EXAMPLE" > "$filled"
  run docker compose --project-directory "$OTA_DIR" -f "$COMPOSE" --env-file "$filled" config --quiet
  [ "$status" -eq 0 ] || fail "docker compose refused the file with the example filled in: $output"
  run docker compose --project-directory "$OTA_DIR" -f "$COMPOSE" --env-file "$EXAMPLE" config --quiet
  [ "$status" -ne 0 ] || fail "docker compose accepted the unedited example, so a server could start with a known secret"
  # One secret left empty at a time: some Compose releases name every empty
  # variable in one error, others only the first they meet.
  for name in $SECRETS; do
    sed -E "s/^$name=.*/$name=/" "$filled" > "$BATS_TEST_TMPDIR/without-$name.env"
    run docker compose --project-directory "$OTA_DIR" -f "$COMPOSE" --env-file "$BATS_TEST_TMPDIR/without-$name.env" config --quiet
    [ "$status" -ne 0 ] || fail "docker compose accepted an empty $name"
    contains "$output" "set $name in .env" || fail "the empty $name was not named: $output"
  done
  run env -i PATH="$PATH" HOME="$HOME" docker compose --project-directory "$BATS_TEST_TMPDIR" -f "$COMPOSE" \
    --env-file /dev/null config --quiet
  [ "$status" -ne 0 ] || fail "docker compose accepted the file with no variables set"
  contains "$output" " in .env" || fail "the missing variable was not named: $output"
}
