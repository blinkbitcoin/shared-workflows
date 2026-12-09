#!/usr/bin/env bats
# Every assertion ends in `|| fail "..."` - see test_helper.bash.
#
# scripts/release/app-env-file.sh: write the APP_ENV_FILE secret's text to the
# app-env-file path under the app's directory, masking each value and logging
# only the names, and remove it again after the build lane.
load test_helper

setup() {
  export GITHUB_WORKSPACE="$BATS_TEST_TMPDIR/workspace" WORKING_DIRECTORY=app
  APP="$GITHUB_WORKSPACE/app"
  mkdir -p "$APP"
  export GITHUB_ENV="$BATS_TEST_TMPDIR/github_env"
  : > "$GITHUB_ENV"
  unset WORKFLOWS_APP_ENV WORKFLOWS_APP_ENV_FILE WORKFLOWS_APP_ENV_WRITTEN
}

script() { run bash "$REPO_ROOT/scripts/release/app-env-file.sh" "$@"; }
written() { sed -n 's/^WORKFLOWS_APP_ENV_WRITTEN=//p' "$GITHUB_ENV"; }

@test "with no secret nothing is written, and remove has nothing to remove" {
  script write
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "APP_ENV_FILE not set - no app env file written" || fail "output: $output"
  [ -z "$(ls -A "$APP")" ] || fail "wrote: $(ls -A "$APP")"
  [ ! -s "$GITHUB_ENV" ] || fail "published: $(cat "$GITHUB_ENV")"
  script remove
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  contains "$output" "no app env file was written - nothing to remove" || fail "output: $output"
}

@test "writes the secret's text to .env in the app's directory, for the runner user alone, and publishes its path" {
  WORKFLOWS_APP_ENV=$'BREEZ_API_KEY=breez-value\nBREEZ_NETWORK=mainnet' script write
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(cat "$APP/.env")" = $'BREEZ_API_KEY=breez-value\nBREEZ_NETWORK=mainnet' ] || fail "content: $(cat "$APP/.env")"
  [ "$(tail -c 1 "$APP/.env" | od -An -c | tr -d ' ')" = '\n' ] || fail "no trailing newline"
  [ "$(ls -l "$APP/.env" | cut -c1-10)" = "-rw-------" ] || fail "mode: $(ls -l "$APP/.env")"
  [ "$(written)" = "$(cd "$APP" && pwd -P)/.env" ] || fail "published: $(cat "$GITHUB_ENV")"
  contains "$output" "APP_ENV_FILE -> .env (2 variable(s): BREEZ_API_KEY, BREEZ_NETWORK)" || fail "output: $output"
  traced "$output" "Write the app env file" || fail "no trace: $output"
}

@test "each value is masked and never printed; quotes, export, CR, comments and empty values are read as dotenv writes them" {
  WORKFLOWS_APP_ENV=$'# the release keys\nexport SPARK_TOKEN_IDENTIFIER=spark-value\nIPINFO_API_KEY="quoted value"\nGEO_IPIFY_API_KEY=\'single\'\nIGNORE_LOGS=\nCRLF_KEY=crlf-value\r\n\n' script write
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  masks="$(printf '%s\n' "$output" | grep '^::add-mask::' | sed 's/^::add-mask:://')"
  [ "$masks" = $'spark-value\nquoted value\nsingle\ncrlf-value' ] || fail "masks: $masks"
  not_contains "$(printf '%s\n' "$output" | grep -v '^::add-mask::')" "spark-value" || fail "a value leaked: $output"
  contains "$output" "(5 variable(s): SPARK_TOKEN_IDENTIFIER, IPINFO_API_KEY, GEO_IPIFY_API_KEY, IGNORE_LOGS, CRLF_KEY)" || fail "output: $output"
  # One trailing newline, however many the secret ended with.
  [ "$(tail -n 1 "$APP/.env")" = $'CRLF_KEY=crlf-value\r' ] || fail "last line: $(tail -n 1 "$APP/.env" | od -c)"
}

@test "app-env-file names another file, in a subdirectory the checkout has" {
  mkdir -p "$APP/config"
  WORKFLOWS_APP_ENV='A=1' WORKFLOWS_APP_ENV_FILE=config/.env.ci script write
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(cat "$APP/config/.env.ci")" = 'A=1' ] || fail "not written"
  [ ! -e "$APP/.env" ] || fail "wrote .env too"
  contains "$output" "APP_ENV_FILE -> config/.env.ci (1 variable(s): A)" || fail "output: $output"
}

@test "a path outside the app's directory fails before anything is written" {
  for bad in /etc/app.env ../.env sub/../../.env; do
    WORKFLOWS_APP_ENV='A=1' WORKFLOWS_APP_ENV_FILE="$bad" script write
    [ "$status" -ne 0 ] || fail "accepted '$bad': $output"
    contains "$output" "app-env-file '$bad' is not a path inside the app's directory" || fail "'$bad' not named: $output"
    contains "$output" "such as .env or .env.ci" || fail "no fix for '$bad': $output"
  done
  [ -z "$(ls -A "$APP")" ] || fail "wrote: $(ls -A "$APP")"
  [ ! -s "$GITHUB_ENV" ] || fail "published: $(cat "$GITHUB_ENV")"
}

@test "an empty app-env-file is the default, .env" {
  WORKFLOWS_APP_ENV='A=1' WORKFLOWS_APP_ENV_FILE='' script write
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ "$(cat "$APP/.env")" = 'A=1' ] || fail "not written to .env"
}

@test "a file the checkout already holds is not overwritten" {
  printf 'COMMITTED=1\n' > "$APP/.env"
  WORKFLOWS_APP_ENV='A=1' script write
  [ "$status" -ne 0 ] || fail "overwrote it: $output"
  contains "$output" "app-env-file '.env' is already in the checkout, and APP_ENV_FILE would overwrite it" || fail "output: $output"
  [ "$(cat "$APP/.env")" = 'COMMITTED=1' ] || fail "changed: $(cat "$APP/.env")"
  ln -s /nowhere "$APP/.env.ci"
  WORKFLOWS_APP_ENV='A=1' WORKFLOWS_APP_ENV_FILE=.env.ci script write
  [ "$status" -ne 0 ] || fail "wrote through a dangling link: $output"
}

@test "a directory the checkout does not have fails, naming the path" {
  WORKFLOWS_APP_ENV='A=1' WORKFLOWS_APP_ENV_FILE=missing/.env script write
  [ "$status" -ne 0 ] || fail "accepted it: $output"
  contains "$output" "app-env-file 'missing/.env' is in a directory the checkout does not have" || fail "output: $output"
}

@test "a secret with no KEY=VALUE line fails, and leaves no file behind" {
  WORKFLOWS_APP_ENV=$'# only a comment\nnot an assignment' script write
  [ "$status" -ne 0 ] || fail "accepted it: $output"
  contains "$output" "APP_ENV_FILE holds no KEY=VALUE line" || fail "output: $output"
  [ ! -e "$APP/.env" ] || fail "left $(cat "$APP/.env")"
  [ ! -s "$GITHUB_ENV" ] || fail "published: $(cat "$GITHUB_ENV")"
}

@test "remove deletes the file write wrote, and a file already gone is no error" {
  WORKFLOWS_APP_ENV='A=1' script write
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  WORKFLOWS_APP_ENV_WRITTEN="$(written)" script remove
  [ "$status" -eq 0 ] || fail "exited $status: $output"
  [ ! -e "$APP/.env" ] || fail "still there"
  contains "$output" "removed the app env file $(written)" || fail "output: $output"
  WORKFLOWS_APP_ENV_WRITTEN="$(written)" script remove
  [ "$status" -eq 0 ] || fail "a second remove failed: $output"
}

@test "a file remove cannot delete fails, naming it" {
  mkdir -p "$APP/.env/inside"
  WORKFLOWS_APP_ENV_WRITTEN="$APP/.env" script remove
  [ "$status" -ne 0 ] || fail "passed: $output"
  contains "$output" "could not remove the app env file $APP/.env" || fail "output: $output"
}

@test "no or an unknown command prints the usage" {
  script
  [ "$status" -ne 0 ] || fail "passed: $output"
  contains "$output" "usage: app-env-file.sh write|remove" || fail "output: $output"
  script read
  [ "$status" -ne 0 ] || fail "passed: $output"
}
