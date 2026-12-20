#!/usr/bin/env bash
# Build the two images the integration runs use, and print their tags.
#
# Usage: build-images.sh CA_PEM [PLATFORM]
#
# Prints, one per line, integration-runner:<hash> and integration-act:<hash>.
# With PLATFORM (linux/amd64 or linux/arm64) the runner image is built for it
# (docker build --platform), for a scenario whose jobs run there, and PLATFORM
# is in its hash; the act image is always the host's. linux/amd64 builds on
# integration.runnerImageAmd64 (Ubuntu 24.04), every other runner on
# integration.runnerImage (Ubuntu 26.04): run.sh asks for a PLATFORM only when
# it is not the host's, which on an arm64 Mac means Rosetta, and Rosetta lacks
# the openat2 Ubuntu 26.04's tar needs (docs/decisions/0027).
# <hash> is the first 16 hex digits of the SHA-256 of the image's Dockerfile,
# its base image digest (and the tool's version and SHA-256) and CA_PEM, so a
# change to any of them is a new tag and
# an unchanged checkout never rebuilds: an image is built only when its tag is
# missing. The base digests and the act version come from
# packages/app-tooling/versions.json, with the SHA-256 of the act and gh release
# assets for the architecture being built (integration.actSha256, ghSha256),
# which the Dockerfiles check the download against; the Dockerfiles are in
# test/integration/images (docs/decisions/0027-integration-tests-sealed-network.md).
#
# A caller captures the tags with $(...), so the log group goes to stderr with
# the build's own output; stdout carries the two tags and nothing else.
set -euo pipefail
source "$(dirname "$0")/../lib/common.sh"

ca_pem="${1:?usage: build-images.sh CA_PEM [PLATFORM]}"
runner_platform="${2:-}"
case "$runner_platform" in
  "" | linux/amd64 | linux/arm64) ;;
  *) die "PLATFORM is $runner_platform: the runner image is built for linux/amd64 or linux/arm64" ;;
esac
[ -f "$ca_pem" ] || die "no such file: $ca_pem (make it with scripts/integration/test-ca.sh DIR HOST...)"

root="$(cd "$(dirname "$0")/../.." && pwd)"
table="$root/packages/app-tooling/versions.json"
images="$root/test/integration/images"

# The pins, each read on a line of its own so a failure stops the script.
runner_base="$(yq -r '.integration.runnerImage' "$table")"
runner_base_amd64="$(yq -r '.integration.runnerImageAmd64' "$table")"
act_base="$(yq -r '.integration.actImage' "$table")"
act_version="$(yq -r '.mise[] | select(.tool == "act") | .version' "$table")"
gh_version="$(yq -r '.integration.gh' "$table")"
ruby_version="$(yq -r '.integration.ruby' "$table")"
bundler_version="$(yq -r '.integration.bundler' "$table")"
for pin in "$runner_base" "$runner_base_amd64" "$act_base" "$act_version" "$gh_version" "$ruby_version" "$bundler_version"; do
  [ -n "$pin" ] && [ "$pin" != null ] || die "$table lacks a pin the integration images need (integration.runnerImage, integration.runnerImageAmd64, integration.actImage, integration.gh, integration.ruby, integration.bundler or the act version)"
done

# The architecture an image is built for, as each tool's release names it:
# the runner's is PLATFORM's, else the host's; the act image is the host's.
host_arch() {
  case "$(uname -m)" in
    aarch64 | arm64) printf 'arm64\n' ;;
    x86_64 | amd64) printf 'amd64\n' ;;
    *) die "no integration image for $(uname -m): arm64 and amd64 only" ;;
  esac
}
host="$(host_arch)"
runner_arch="${runner_platform#linux/}"
[ -n "$runner_arch" ] || runner_arch="$host"
act_arch="$host"
[ "$act_arch" != amd64 ] || act_arch=x86_64

# sha_pin KEY ARCH - the pinned SHA-256 at integration.KEY.ARCH, or a setup error naming it.
sha_pin() {
  local value
  value="$(yq -r ".integration.$1.\"$2\"" "$table")"
  [ -n "$value" ] && [ "$value" != null ] || die_fix "$table has no integration.$1.$2: the integration image for $2 needs the SHA-256 of that release asset" "add it under integration.$1 in packages/app-tooling/versions.json, from the release's checksums file confirmed against the downloaded asset"
  printf '%s\n' "$value"
}
gh_sha256="$(sha_pin ghSha256 "$runner_arch")"
act_sha256="$(sha_pin actSha256 "$act_arch")"

# The base the runner image is built on, for PLATFORM (the header says why).
[ "$runner_platform" != linux/amd64 ] || runner_base="$runner_base_amd64"

work="$(mktemp -d)"
# shellcheck disable=SC2016 # at_exit runs it later, as a trap would
at_exit 'rm -rf "$work"'

# hash_of DOCKERFILE PIN... - the checksum a tag carries: the first 16 hex
# digits of the SHA-256 of the Dockerfile, each pin on a line and the
# authority. cksum's 32-bit CRC was too short to trust as a name for what an
# image holds.
hash_of() {
  local sum
  { cat "$1"; shift; printf '%s\n' "$@"; cat "$ca_pem"; } > "$work/hashed" || die "could not read what the tag of $1 is made from"
  sum="$(sha256_file "$work/hashed")"
  printf '%s\n' "${sum:0:16}"
}

# build_image NAME TAG DOCKERFILE BASE BUILD_ARG... - build TAG unless it
# exists, with BASE and each BUILD_ARG, a NAME=VALUE for --build-arg.
build_image() {
  local name="$1" tag="$2" dockerfile="$3" base="$4" context argument
  local arguments=()
  shift 4
  for argument in "$@"; do
    arguments+=(--build-arg "$argument")
  done
  if docker image inspect "$tag" > /dev/null 2>&1; then
    printf 'integration image %s exists\n' "$tag" >&2
    return 0
  fi
  context="$work/$name"
  mkdir -p "$context"
  cp "$dockerfile" "$context/Dockerfile"
  cp "$ca_pem" "$context/ca.pem"
  docker build ${platform_flag[@]+"${platform_flag[@]}"} --build-arg "BASE=$base" "${arguments[@]}" -t "$tag" "$context" >&2 \
    || die "building the integration $name image $tag failed"
}

runner_pins=("$runner_base" "$gh_version" "$gh_sha256" "$ruby_version" "$bundler_version")
[ -z "$runner_platform" ] || runner_pins+=("$runner_platform")
runner_tag="integration-runner:$(hash_of "$images/runner.Dockerfile" "${runner_pins[@]}")"
act_tag="integration-act:$(hash_of "$images/act.Dockerfile" "$act_base" "$act_version" "$act_sha256")"

group "Build integration images" >&2
platform_flag=()
[ -z "$runner_platform" ] || platform_flag=(--platform "$runner_platform")
build_image runner "$runner_tag" "$images/runner.Dockerfile" "$runner_base" \
  "GH_VERSION=$gh_version" "GH_SHA256=$gh_sha256" "RUBY_VERSION=$ruby_version" "BUNDLER_VERSION=$bundler_version"
platform_flag=()
build_image act "$act_tag" "$images/act.Dockerfile" "$act_base" "ACT_VERSION=$act_version" "ACT_SHA256=$act_sha256"
endgroup >&2

printf '%s\n%s\n' "$runner_tag" "$act_tag"
exit
