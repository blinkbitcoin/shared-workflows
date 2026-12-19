#!/usr/bin/env bats
# Every assertion ends in `|| fail "..."` - see test_helper.bash.
#
# scripts/integration/build-images.sh: the two images the integration runs use.
# docker is a fake that records its calls; versions.json is the real one.
#
# Covered: the two tags on stdout and nothing else, an existing tag skipping its
# build, a missing tag building with the base digest and the act version from
# versions.json, the tag following the Dockerfile, the base digest and the
# authority, a failed build naming its image, a missing or absent authority
# file or one that cannot be read, a versions.json without the pins or the gh
# pin, the tags 16 hex digits of a SHA-256, the runner tag following the gh
# pin, the pinned asset digests (per architecture, in the build arguments and
# the tags, a missing one a setup error), and the traced group. The
# Dockerfiles themselves are built for real once by hand (the task report),
# since a bats suite does not pull images.

bats_require_minimum_version 1.5.0
load test_helper

SCRIPT="$REPO_ROOT/scripts/integration/build-images.sh"
TABLE="$REPO_ROOT/packages/app-tooling/versions.json"

setup() {
  require_cmd yq
  CA="$BATS_TEST_TMPDIR/ca.pem"
  printf 'authority one\n' > "$CA"
  # `image inspect TAG` succeeds for a tag listed in $FAKE_DOCKER_EXISTING (a
  # file); `build` succeeds unless $FAKE_DOCKER_FAIL_BUILD is set.
  export FAKE_DOCKER_EXISTING="$BATS_TEST_TMPDIR/existing"
  : > "$FAKE_DOCKER_EXISTING"
  stub_cmd docker - <<'BODY'
case "$1 $2" in
  "image inspect") grep -qxF "$3" "$FAKE_DOCKER_EXISTING" ;;
  "build "*) [ -z "${FAKE_DOCKER_FAIL_BUILD:-}" ] || { echo "build broke" >&2; exit 1; } ;;
esac
BODY
}

# builds - the `docker build` lines the fake saw.
builds() { stub_calls docker | grep '^build ' || true; }

@test "builds both images when neither exists, and prints their tags and nothing else" {
  run --separate-stderr bash "$SCRIPT" "$CA"
  [ "$status" -eq 0 ] || fail "status $status: $output $stderr"
  [ "${#lines[@]}" -eq 2 ] || fail "stdout was not two lines: $output"
  [[ "${lines[0]}" =~ ^integration-runner:[0-9a-f]{16}$ ]] || fail "runner tag: ${lines[0]}"
  [[ "${lines[1]}" =~ ^integration-act:[0-9a-f]{16}$ ]] || fail "act tag: ${lines[1]}"
  [ "$(builds | wc -l | tr -d ' ')" -eq 2 ] || fail "builds: $(builds)"
}

@test "each build gets the base digest from versions.json, the runner image the gh version, the act image the act version" {
  run bash "$SCRIPT" "$CA"
  [ "$status" -eq 0 ] || fail "status $status: $output"
  local runner act version gh
  runner="$(yq -r '.integration.runnerImage' "$TABLE")"
  act="$(yq -r '.integration.actImage' "$TABLE")"
  version="$(yq -r '.mise[] | select(.tool == "act") | .version' "$TABLE")"
  gh="$(yq -r '.integration.gh' "$TABLE")"
  [[ "$gh" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || fail "integration.gh is not a version: $gh"
  [[ "$runner" == *@sha256:* ]] || fail "runnerImage is not a digest: $runner"
  [[ "$act" == *@sha256:* ]] || fail "actImage is not a digest: $act"
  builds | grep -qF -- "--build-arg BASE=$runner --build-arg GH_VERSION=$gh" || fail "no runner build with BASE=$runner and GH_VERSION=$gh: $(builds)"
  builds | grep -qF -- "--build-arg BASE=$act --build-arg ACT_VERSION=$version" || fail "no act build with BASE=$act and ACT_VERSION=$version: $(builds)"
}

@test "an authority that cannot be read fails, naming what the tag is made from, and builds nothing" {
  [ "$(id -u)" -ne 0 ] || skip "root reads a file whatever its mode"
  chmod 000 "$CA"
  run bash "$SCRIPT" "$CA"
  chmod 644 "$CA"
  [ "$status" -eq 1 ] || fail "status $status: $output"
  contains "$output" "could not read what the tag of" || fail "no reason: $output"
  [ -z "$(builds)" ] || fail "built: $(builds)"
}

@test "an image whose tag exists is not built again" {
  local tags
  tags="$(bash "$SCRIPT" "$CA" 2>/dev/null)"
  : > "$(stub_log docker)"
  printf '%s\n' "$tags" > "$FAKE_DOCKER_EXISTING"
  run bash "$SCRIPT" "$CA"
  [ "$status" -eq 0 ] || fail "status $status: $output"
  [ -z "$(builds)" ] || fail "built again: $(builds)"
}

@test "only the missing image is built" {
  local tags
  tags="$(bash "$SCRIPT" "$CA" 2>/dev/null)"
  : > "$(stub_log docker)"
  printf '%s\n' "${tags%%$'\n'*}" > "$FAKE_DOCKER_EXISTING"
  run bash "$SCRIPT" "$CA"
  [ "$status" -eq 0 ] || fail "status $status: $output"
  [ "$(builds | wc -l | tr -d ' ')" -eq 1 ] || fail "builds: $(builds)"
  builds | grep -q 'ACT_VERSION' || fail "the act image was not the one built: $(builds)"
}

@test "the same inputs give the same tags, and another authority gives other tags" {
  local first second third
  first="$(bash "$SCRIPT" "$CA" 2>/dev/null)"
  second="$(bash "$SCRIPT" "$CA" 2>/dev/null)"
  [ "$first" = "$second" ] || fail "tags changed with nothing: $first / $second"
  printf 'authority two\n' > "$CA"
  third="$(bash "$SCRIPT" "$CA" 2>/dev/null)"
  [ "$third" != "$first" ] || fail "a new authority kept the tags"
  [ "$(sed -n 1p <<< "$third")" != "$(sed -n 1p <<< "$first")" ] || fail "the runner tag did not follow the authority"
  [ "$(sed -n 2p <<< "$third")" != "$(sed -n 2p <<< "$first")" ] || fail "the act tag did not follow the authority"
}

@test "the build context holds the Dockerfile and the authority" {
  stub_cmd docker - <<'BODY'
case "$1 $2" in
  "image inspect") exit 1 ;;
  "build "*)
    context="${@: -1}"
    { ls "$context"; cat "$context/ca.pem"; } >> "$BATS_TEST_TMPDIR/context.log"
    ;;
esac
BODY
  run bash "$SCRIPT" "$CA"
  [ "$status" -eq 0 ] || fail "status $status: $output"
  grep -qx Dockerfile "$BATS_TEST_TMPDIR/context.log" || fail "no Dockerfile in the context"
  grep -qx ca.pem "$BATS_TEST_TMPDIR/context.log" || fail "no ca.pem in the context"
  grep -qx 'authority one' "$BATS_TEST_TMPDIR/context.log" || fail "the context's authority is not CA_PEM"
}

@test "a failed build exits non-zero naming the image" {
  export FAKE_DOCKER_FAIL_BUILD=1
  run bash "$SCRIPT" "$CA"
  [ "$status" -ne 0 ] || fail "a failed build was ignored"
  [[ "$output" == *"integration runner image integration-runner:"* ]] || fail "the image is not named: $output"
  [[ "$output" == *"build broke"* ]] || fail "docker's own message was lost: $output"
}

@test "a failed act image build names the act image" {
  local tags
  tags="$(bash "$SCRIPT" "$CA" 2>/dev/null)"
  printf '%s\n' "${tags%%$'\n'*}" > "$FAKE_DOCKER_EXISTING"
  export FAKE_DOCKER_FAIL_BUILD=1
  run bash "$SCRIPT" "$CA"
  [ "$status" -ne 0 ] || fail "a failed build was ignored"
  [[ "$output" == *"integration act image integration-act:"* ]] || fail "the image is not named: $output"
}

@test "the build is traced as Build integration images" {
  run bash "$SCRIPT" "$CA"
  [ "$status" -eq 0 ] || fail "status $status: $output"
  traced "$output" "Build integration images" || fail "not traced: $output"
}

@test "no argument is a usage error" {
  run bash "$SCRIPT"
  [ "$status" -ne 0 ] || fail "no argument was accepted"
  [[ "$output" == *"usage: build-images.sh CA_PEM"* ]] || fail "no usage line: $output"
}

@test "a missing authority file says how to make one" {
  run bash "$SCRIPT" "$BATS_TEST_TMPDIR/absent.pem"
  [ "$status" -ne 0 ] || fail "a missing authority was accepted"
  [[ "$output" == *"no such file"* && "$output" == *"test-ca.sh"* ]] || fail "no fix named: $output"
  [ -z "$(stub_calls docker)" ] || fail "docker ran: $(stub_calls docker)"
}

@test "a versions.json without the integration pins is refused" {
  local copy="$BATS_TEST_TMPDIR/repo"
  mkdir -p "$copy/scripts/integration" "$copy/scripts/lib" "$copy/packages/app-tooling" "$copy/test/integration"
  cp "$SCRIPT" "$copy/scripts/integration/"
  cp "$REPO_ROOT/scripts/lib/common.sh" "$copy/scripts/lib/"
  cp -R "$REPO_ROOT/test/integration/images" "$copy/test/integration/"
  yq -o=json 'del(.integration)' "$TABLE" > "$copy/packages/app-tooling/versions.json"
  run bash "$copy/scripts/integration/build-images.sh" "$CA"
  [ "$status" -ne 0 ] || fail "missing pins were accepted"
  [[ "$output" == *"integration.runnerImage"* ]] || fail "the pin is not named: $output"
}

@test "another gh version gives another runner tag and keeps the act tag" {
  local copy="$BATS_TEST_TMPDIR/repo" first second
  mkdir -p "$copy/scripts/integration" "$copy/scripts/lib" "$copy/packages/app-tooling" "$copy/test/integration"
  cp "$SCRIPT" "$copy/scripts/integration/"
  cp "$REPO_ROOT/scripts/lib/common.sh" "$copy/scripts/lib/"
  cp -R "$REPO_ROOT/test/integration/images" "$copy/test/integration/"
  cp "$TABLE" "$copy/packages/app-tooling/versions.json"
  first="$(bash "$copy/scripts/integration/build-images.sh" "$CA" 2>/dev/null)"
  yq -o=json -i '.integration.gh = "0.0.1"' "$copy/packages/app-tooling/versions.json"
  second="$(bash "$copy/scripts/integration/build-images.sh" "$CA" 2>/dev/null)"
  [ "$(sed -n 1p <<< "$second")" != "$(sed -n 1p <<< "$first")" ] || fail "the runner tag did not follow the gh version"
  [ "$(sed -n 2p <<< "$second")" = "$(sed -n 2p <<< "$first")" ] || fail "the act tag moved with the gh version"
}

@test "a versions.json without the gh pin is refused, naming it" {
  local copy="$BATS_TEST_TMPDIR/repo"
  mkdir -p "$copy/scripts/integration" "$copy/scripts/lib" "$copy/packages/app-tooling" "$copy/test/integration"
  cp "$SCRIPT" "$copy/scripts/integration/"
  cp "$REPO_ROOT/scripts/lib/common.sh" "$copy/scripts/lib/"
  cp -R "$REPO_ROOT/test/integration/images" "$copy/test/integration/"
  yq -o=json 'del(.integration.gh)' "$TABLE" > "$copy/packages/app-tooling/versions.json"
  run bash "$copy/scripts/integration/build-images.sh" "$CA"
  [ "$status" -ne 0 ] || fail "a missing gh pin was accepted"
  [[ "$output" == *"integration.gh"* ]] || fail "the pin is not named: $output"
  [ -z "$(builds)" ] || fail "built without the pin: $(builds)"
}

@test "the runner image gets the Ruby and Bundler pins, and another of either gives another runner tag and keeps the act tag" {
  local copy="$BATS_TEST_TMPDIR/repo" first second third ruby bundler
  ruby="$(yq -r '.integration.ruby' "$TABLE")"
  bundler="$(yq -r '.integration.bundler' "$TABLE")"
  [[ "$ruby" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || fail "integration.ruby is not a version: $ruby"
  [[ "$bundler" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || fail "integration.bundler is not a version: $bundler"
  run bash "$SCRIPT" "$CA"
  [ "$status" -eq 0 ] || fail "status $status: $output"
  builds | grep -qF -- "--build-arg RUBY_VERSION=$ruby --build-arg BUNDLER_VERSION=$bundler" || fail "no runner build with RUBY_VERSION=$ruby and BUNDLER_VERSION=$bundler: $(builds)"
  mkdir -p "$copy/scripts/integration" "$copy/scripts/lib" "$copy/packages/app-tooling" "$copy/test/integration"
  cp "$SCRIPT" "$copy/scripts/integration/"
  cp "$REPO_ROOT/scripts/lib/common.sh" "$copy/scripts/lib/"
  cp -R "$REPO_ROOT/test/integration/images" "$copy/test/integration/"
  cp "$TABLE" "$copy/packages/app-tooling/versions.json"
  first="$(bash "$copy/scripts/integration/build-images.sh" "$CA" 2>/dev/null)"
  yq -o=json -i '.integration.ruby = "0.0.1"' "$copy/packages/app-tooling/versions.json"
  second="$(bash "$copy/scripts/integration/build-images.sh" "$CA" 2>/dev/null)"
  yq -o=json -i '.integration.bundler = "0.0.1"' "$copy/packages/app-tooling/versions.json"
  third="$(bash "$copy/scripts/integration/build-images.sh" "$CA" 2>/dev/null)"
  [ "$(sed -n 1p <<< "$second")" != "$(sed -n 1p <<< "$first")" ] || fail "the runner tag did not follow the Ruby version"
  [ "$(sed -n 1p <<< "$third")" != "$(sed -n 1p <<< "$second")" ] || fail "the runner tag did not follow the Bundler version"
  [ "$(sed -n 2p <<< "$third")" = "$(sed -n 2p <<< "$first")" ] || fail "the act tag moved with the Ruby or Bundler version"
}

@test "a versions.json without the Ruby or the Bundler pin is refused, naming it" {
  local copy="$BATS_TEST_TMPDIR/repo" pin
  mkdir -p "$copy/scripts/integration" "$copy/scripts/lib" "$copy/packages/app-tooling" "$copy/test/integration"
  cp "$SCRIPT" "$copy/scripts/integration/"
  cp "$REPO_ROOT/scripts/lib/common.sh" "$copy/scripts/lib/"
  cp -R "$REPO_ROOT/test/integration/images" "$copy/test/integration/"
  for pin in ruby bundler; do
    yq -o=json "del(.integration.$pin)" "$TABLE" > "$copy/packages/app-tooling/versions.json"
    run bash "$copy/scripts/integration/build-images.sh" "$CA"
    [ "$status" -ne 0 ] || fail "a missing $pin pin was accepted"
    [[ "$output" == *"integration.$pin"* ]] || fail "the $pin pin is not named: $output"
  done
  [ -z "$(builds)" ] || fail "built without the pin: $(builds)"
}

@test "the runner image installs the shared libraries chrome-headless-shell needs" {
  dockerfile="$REPO_ROOT/test/integration/images/runner.Dockerfile"
  # Without them mermaid-cli's browser exits 127 in the check-diagrams step.
  # libatk-bridge2.0-0t64 and libcups2t64 were the two the amd64 image still
  # lacked in December 2026: `ldd` on puppeteer's chrome-headless-shell and
  # chrome named them as not found, and the nightly's check scenario failed.
  for package in libnspr4 libnss3 libatk1.0-0t64 libatk-bridge2.0-0t64 libatspi2.0-0t64 libcups2t64 \
    libxcomposite1 libxdamage1 libxfixes3 libxrandr2 libgbm1 libxkbcommon0 libasound2t64; do
    grep -Eq "(^| )${package//./\\.}( |\$)" "$dockerfile" || fail "runner.Dockerfile does not install $package"
  done
}

@test "the runner image points Node, OpenSSL and Python's requests at the test authority" {
  dockerfile="$REPO_ROOT/test/integration/images/runner.Dockerfile"
  # requests reads certifi's bundle unless REQUESTS_CA_BUNDLE names another:
  # without it Semgrep's registry fetches fail their TLS handshake.
  for setting in NODE_EXTRA_CA_CERTS=/etc/integration/ca.pem SSL_CERT_FILE=/etc/ssl/certs/ca-certificates.crt \
    REQUESTS_CA_BUNDLE=/etc/ssl/certs/ca-certificates.crt; do
    grep -Eq "^(ENV )? *${setting}( \\\\)?\$" "$dockerfile" || fail "runner.Dockerfile does not set $setting"
  done
}

@test "the runner image points every JVM at a PKCS12 truststore holding the test authority, and keeps no java of its own" {
  dockerfile="$REPO_ROOT/test/integration/images/runner.Dockerfile"
  store=/etc/integration/java-truststore.p12
  # A job's JDK comes at job time (mise's java, actions/setup-java) with its own
  # cacerts: without the variable Gradle's TLS to the package proxy fails with
  # PKIX path building failed.
  grep -Fq "ENV JAVA_TOOL_OPTIONS=\"-Djavax.net.ssl.trustStore=$store -Djavax.net.ssl.trustStoreType=PKCS12 -Djavax.net.ssl.trustStorePassword=changeit\"" "$dockerfile" \
    || fail "runner.Dockerfile does not point JAVA_TOOL_OPTIONS at $store"
  grep -Fq -- "-importkeystore -noprompt -srckeystore /etc/ssl/certs/java/cacerts" "$dockerfile" || fail "the truststore does not start from the system authorities"
  grep -Fq -- "-importcert -noprompt -alias integration-test-authority -file /etc/integration/ca.pem" "$dockerfile" || fail "the truststore does not take the test authority"
  grep -Fq -- "-list -keystore \"\$store\" -storetype PKCS12 -storepass changeit -alias integration-test-authority" "$dockerfile" || fail "the build does not fail on a store without the test authority"
  grep -Fq 'comm -13 /tmp/packages-before /tmp/packages-after | xargs -r env DEBIAN_FRONTEND=noninteractive apt-get purge -y' "$dockerfile" || fail "the JRE installed for keytool is not purged"
  grep -Fxq '    ! command -v java' "$dockerfile" || fail "the build does not fail when a java is left on PATH"
  ! grep -q 'lib/security/cacerts' "$dockerfile" || fail "a per-JDK cacerts import is back; JAVA_TOOL_OPTIONS covers every JDK"
}

@test "with a PLATFORM the runner image is built for it under a tag of its own, and the act image stays the host's" {
  local native amd64 arm64
  native="$(bash "$SCRIPT" "$CA" 2>/dev/null)"
  ! builds | grep -q -- "--platform" || fail "a build without PLATFORM named one: $(builds)"
  : > "$(stub_log docker)"
  run --separate-stderr bash "$SCRIPT" "$CA" linux/amd64
  [ "$status" -eq 0 ] || fail "status $status: $output $stderr"
  amd64="$output"
  [ "${#lines[@]}" -eq 2 ] || fail "stdout was not two lines: $output"
  [ "${lines[0]}" != "$(sed -n 1p <<< "$native")" ] || fail "the amd64 runner shares the host's tag: ${lines[0]}"
  [ "${lines[1]}" = "$(sed -n 2p <<< "$native")" ] || fail "the act tag moved with PLATFORM: ${lines[1]}"
  builds | grep -F -- "-t ${lines[0]} " | grep -qF -- "build --platform linux/amd64 --build-arg BASE=" || fail "the runner was not built for linux/amd64: $(builds)"
  builds | grep -F -- "-t ${lines[1]} " | grep -qv -- "--platform" || fail "the act image was built for PLATFORM: $(builds)"
  arm64="$(bash "$SCRIPT" "$CA" linux/arm64 2>/dev/null)"
  [ "$(sed -n 1p <<< "$arm64")" != "$(sed -n 1p <<< "$amd64")" ] || fail "two platforms share one runner tag"
}

@test "a PLATFORM other than linux/amd64 or linux/arm64 is refused before anything is built" {
  run bash "$SCRIPT" "$CA" windows/amd64
  [ "$status" -ne 0 ] || fail "windows/amd64 was accepted: $output"
  contains "$output" "PLATFORM is windows/amd64" || fail "the platform is not named: $output"
  [ -z "$(builds)" ] || fail "built anyway: $(builds)"
}

@test "the runner base follows PLATFORM: linux/amd64 builds on runnerImageAmd64 (Ubuntu 24.04), arm64 and the host's on runnerImage" {
  local base amd64 platform
  base="$(yq -r '.integration.runnerImage' "$TABLE")"
  amd64="$(yq -r '.integration.runnerImageAmd64' "$TABLE")"
  [[ "$amd64" =~ ^catthehacker/ubuntu@sha256:[0-9a-f]{64}$ ]] || fail "runnerImageAmd64 is not pinned by digest: $amd64"
  [ "$amd64" != "$base" ] || fail "the amd64 base is the default one"
  run bash "$SCRIPT" "$CA" linux/amd64
  [ "$status" -eq 0 ] || fail "status $status: $output"
  builds | grep -qF -- "build --platform linux/amd64 --build-arg BASE=$amd64 " || fail "the amd64 runner is not built on $amd64: $(builds)"
  ! builds | grep -qF -- "BASE=$base " || fail "the amd64 run used the default base: $(builds)"
  for platform in linux/arm64 ""; do
    : > "$(stub_log docker)"
    run bash "$SCRIPT" "$CA" ${platform:+"$platform"}
    [ "$status" -eq 0 ] || fail "${platform:-host}: status $status: $output"
    builds | grep -F -- "--build-arg GH_VERSION=" | grep -qF -- "--build-arg BASE=$base " || fail "${platform:-host}: the runner is not built on $base: $(builds)"
    ! builds | grep -qF -- "BASE=$amd64 " || fail "${platform:-host}: built on the amd64 base: $(builds)"
  done
}

@test "a versions.json without the amd64 runner base is refused, naming it" {
  local copy="$BATS_TEST_TMPDIR/repo"
  mkdir -p "$copy/scripts/integration" "$copy/scripts/lib" "$copy/packages/app-tooling" "$copy/test/integration"
  cp "$SCRIPT" "$copy/scripts/integration/"
  cp "$REPO_ROOT/scripts/lib/common.sh" "$copy/scripts/lib/"
  cp -R "$REPO_ROOT/test/integration/images" "$copy/test/integration/"
  yq -o=json 'del(.integration.runnerImageAmd64)' "$TABLE" > "$copy/packages/app-tooling/versions.json"
  run bash "$copy/scripts/integration/build-images.sh" "$CA"
  [ "$status" -ne 0 ] || fail "a missing amd64 base was accepted"
  [[ "$output" == *"integration.runnerImageAmd64"* ]] || fail "the pin is not named: $output"
  [ -z "$(builds)" ] || fail "built without the pin: $(builds)"
}

# host_is ARCH - make `uname -m` answer ARCH, so the act image and an unnamed PLATFORM follow it.
host_is() { stub_cmd uname "echo $1"; }

# repo_copy - a copy of the script, its helpers, the Dockerfiles and versions.json to edit; prints its root.
repo_copy() {
  local copy="$BATS_TEST_TMPDIR/repo"
  mkdir -p "$copy/scripts/integration" "$copy/scripts/lib" "$copy/packages/app-tooling" "$copy/test/integration"
  cp "$SCRIPT" "$copy/scripts/integration/"
  cp "$REPO_ROOT/scripts/lib/common.sh" "$copy/scripts/lib/"
  cp -R "$REPO_ROOT/test/integration/images" "$copy/test/integration/"
  cp "$TABLE" "$copy/packages/app-tooling/versions.json"
  printf '%s\n' "$copy"
}

@test "versions.json pins the SHA-256 of the act and gh assets for every architecture the images build for" {
  local arch digest
  for arch in arm64 x86_64; do
    digest="$(yq -r ".integration.actSha256.$arch" "$TABLE")"
    [[ "$digest" =~ ^[0-9a-f]{64}$ ]] || fail "integration.actSha256.$arch is not a SHA-256: $digest"
  done
  for arch in arm64 amd64; do
    digest="$(yq -r ".integration.ghSha256.$arch" "$TABLE")"
    [[ "$digest" =~ ^[0-9a-f]{64}$ ]] || fail "integration.ghSha256.$arch is not a SHA-256: $digest"
  done
}

@test "the digest for the architecture reaches the build arguments: the host's for act, PLATFORM's (else the host's) for gh" {
  local act_arm act_x86 gh_arm gh_amd
  act_arm="$(yq -r '.integration.actSha256.arm64' "$TABLE")"
  act_x86="$(yq -r '.integration.actSha256.x86_64' "$TABLE")"
  gh_arm="$(yq -r '.integration.ghSha256.arm64' "$TABLE")"
  gh_amd="$(yq -r '.integration.ghSha256.amd64' "$TABLE")"
  host_is aarch64
  run bash "$SCRIPT" "$CA"
  [ "$status" -eq 0 ] || fail "arm64 host: status $status: $output"
  builds | grep -qF -- "--build-arg GH_SHA256=$gh_arm " || fail "arm64 host: no gh digest $gh_arm: $(builds)"
  builds | grep -qF -- "--build-arg ACT_SHA256=$act_arm" || fail "arm64 host: no act digest $act_arm: $(builds)"
  : > "$(stub_log docker)"
  run bash "$SCRIPT" "$CA" linux/amd64
  [ "$status" -eq 0 ] || fail "arm64 host, amd64 runner: status $status: $output"
  builds | grep -qF -- "--build-arg GH_SHA256=$gh_amd " || fail "amd64 runner: no gh digest $gh_amd: $(builds)"
  builds | grep -qF -- "--build-arg ACT_SHA256=$act_arm" || fail "amd64 runner on an arm64 host: the act digest is not the host's: $(builds)"
  host_is x86_64
  : > "$(stub_log docker)"
  run bash "$SCRIPT" "$CA"
  [ "$status" -eq 0 ] || fail "amd64 host: status $status: $output"
  builds | grep -qF -- "--build-arg GH_SHA256=$gh_amd " || fail "amd64 host: no gh digest $gh_amd: $(builds)"
  builds | grep -qF -- "--build-arg ACT_SHA256=$act_x86" || fail "amd64 host: no act digest $act_x86: $(builds)"
  : > "$(stub_log docker)"
  run bash "$SCRIPT" "$CA" linux/arm64
  [ "$status" -eq 0 ] || fail "amd64 host, arm64 runner: status $status: $output"
  builds | grep -qF -- "--build-arg GH_SHA256=$gh_arm " || fail "arm64 runner: no gh digest $gh_arm: $(builds)"
}

@test "another digest gives another tag for its own image only" {
  local copy first second third
  copy="$(repo_copy)"
  host_is aarch64
  first="$(bash "$copy/scripts/integration/build-images.sh" "$CA" 2>/dev/null)"
  yq -o=json -i '.integration.ghSha256.arm64 = "00"' "$copy/packages/app-tooling/versions.json"
  second="$(bash "$copy/scripts/integration/build-images.sh" "$CA" 2>/dev/null)"
  yq -o=json -i '.integration.actSha256.arm64 = "00"' "$copy/packages/app-tooling/versions.json"
  third="$(bash "$copy/scripts/integration/build-images.sh" "$CA" 2>/dev/null)"
  [ "$(sed -n 1p <<< "$second")" != "$(sed -n 1p <<< "$first")" ] || fail "the runner tag did not follow the gh digest"
  [ "$(sed -n 2p <<< "$second")" = "$(sed -n 2p <<< "$first")" ] || fail "the act tag moved with the gh digest"
  [ "$(sed -n 2p <<< "$third")" != "$(sed -n 2p <<< "$second")" ] || fail "the act tag did not follow the act digest"
  [ "$(sed -n 1p <<< "$third")" = "$(sed -n 1p <<< "$second")" ] || fail "the runner tag moved with the act digest"
}

@test "a digest missing for the architecture is a setup error naming the versions.json key, and nothing is built" {
  local copy
  copy="$(repo_copy)"
  host_is aarch64
  yq -o=json -i 'del(.integration.ghSha256.amd64)' "$copy/packages/app-tooling/versions.json"
  run bash "$copy/scripts/integration/build-images.sh" "$CA" linux/amd64
  [ "$status" -ne 0 ] || fail "a missing gh digest was accepted"
  [[ "$output" == *"integration.ghSha256.amd64"* ]] || fail "the key is not named: $output"
  [[ "$output" == *"Fix:"* ]] || fail "no fix: $output"
  yq -o=json -i 'del(.integration.actSha256)' "$copy/packages/app-tooling/versions.json"
  run bash "$copy/scripts/integration/build-images.sh" "$CA"
  [ "$status" -ne 0 ] || fail "a missing act digest was accepted"
  [[ "$output" == *"integration.actSha256.arm64"* ]] || fail "the key is not named: $output"
  [ -z "$(builds)" ] || fail "built without a digest: $(builds)"
}

@test "an architecture other than arm64 or amd64 is refused" {
  host_is riscv64
  run bash "$SCRIPT" "$CA"
  [ "$status" -ne 0 ] || fail "riscv64 was accepted"
  [[ "$output" == *"riscv64"* ]] || fail "the architecture is not named: $output"
}

@test "the Dockerfiles check the asset against the pinned digest, fail on an empty one, and fetch no checksums file" {
  local file
  for file in act runner; do
    ! grep -qi 'checksums' "$REPO_ROOT/test/integration/images/$file.Dockerfile" || fail "$file.Dockerfile still fetches a checksums file"
  done
  grep -Fq 'echo "$ACT_SHA256  $asset" | sha256sum -c -' "$REPO_ROOT/test/integration/images/act.Dockerfile" || fail "act.Dockerfile does not verify ACT_SHA256"
  grep -Fq 'echo "$GH_SHA256  $asset" | sha256sum -c -' "$REPO_ROOT/test/integration/images/runner.Dockerfile" || fail "runner.Dockerfile does not verify GH_SHA256"
  grep -Fq '[ -n "$ACT_SHA256" ]' "$REPO_ROOT/test/integration/images/act.Dockerfile" || fail "act.Dockerfile accepts an empty digest"
  grep -Fq '[ -n "$GH_SHA256" ]' "$REPO_ROOT/test/integration/images/runner.Dockerfile" || fail "runner.Dockerfile accepts an empty digest"
}
