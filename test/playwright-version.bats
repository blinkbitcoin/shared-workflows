#!/usr/bin/env bats
load test_helper
@test "extracts the playwright version from the lockfile" {
  run bash "$REPO_ROOT/scripts/web/playwright-version.sh" "$FIXTURES/consumer/pnpm-lock.yaml"
  [ "$status" -eq 0 ] || fail "status $status: $output"
  [[ "$output" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || fail "assertion failed; output: $output"
  [ "$output" = "1.65.2" ] || fail "not the fixture lockfile's Playwright: $output"
}
