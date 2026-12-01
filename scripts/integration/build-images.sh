#!/usr/bin/env bash
# Build the two images the integration runs use, and print their tags.
#
# Usage: build-images.sh CA_PEM
#
# Prints, one per line, integration-runner:<hash> and integration-act:<hash>.
# <hash> is the cksum of the image's Dockerfile, its base image digest (and, for
# act, the act version) and CA_PEM, so a change to any of them is a new tag and
# an unchanged checkout never rebuilds: an image is built only when its tag is
# missing. The base digests and the act version come from
# packages/app-tooling/versions.json; the Dockerfiles are in
# test/integration/images (docs/decisions/0027-integration-tests-sealed-network.md).
#
# A caller captures the tags with $(...), so the log group goes to stderr with
# the build's own output; stdout carries the two tags and nothing else.
set -euo pipefail
source "$(dirname "$0")/../lib/common.sh"

ca_pem="${1:?usage: build-images.sh CA_PEM}"
[ -f "$ca_pem" ] || die "no such file: $ca_pem (make it with scripts/integration/test-ca.sh DIR HOST...)"

root="$(cd "$(dirname "$0")/../.." && pwd)"
table="$root/packages/app-tooling/versions.json"
images="$root/test/integration/images"

# The pins, each read on a line of its own so a failure stops the script.
runner_base="$(yq -r '.integration.runnerImage' "$table")"
act_base="$(yq -r '.integration.actImage' "$table")"
act_version="$(yq -r '.mise[] | select(.tool == "act") | .version' "$table")"
for pin in "$runner_base" "$act_base" "$act_version"; do
  [ -n "$pin" ] && [ "$pin" != null ] || die "$table lacks a pin the integration images need (integration.runnerImage, integration.actImage or the act version)"
done

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

# hash_of DOCKERFILE BASE [EXTRA] - the checksum an image's tag carries.
hash_of() {
  { cat "$1"; printf '%s\n' "$2" "${3:-}"; cat "$ca_pem"; } | cksum | cut -d' ' -f1
}

# build_image NAME TAG DOCKERFILE BASE [ACT_VERSION] - build TAG unless it exists.
build_image() {
  local name="$1" tag="$2" dockerfile="$3" base="$4" version="${5:-}" context
  if docker image inspect "$tag" > /dev/null 2>&1; then
    printf 'integration image %s exists\n' "$tag" >&2
    return 0
  fi
  context="$work/$name"
  mkdir -p "$context"
  cp "$dockerfile" "$context/Dockerfile"
  cp "$ca_pem" "$context/ca.pem"
  if [ -n "$version" ]; then
    docker build --build-arg "BASE=$base" --build-arg "ACT_VERSION=$version" -t "$tag" "$context" >&2 \
      || die "building the integration $name image $tag failed"
  else
    docker build --build-arg "BASE=$base" -t "$tag" "$context" >&2 \
      || die "building the integration $name image $tag failed"
  fi
}

runner_tag="integration-runner:$(hash_of "$images/runner.Dockerfile" "$runner_base")"
act_tag="integration-act:$(hash_of "$images/act.Dockerfile" "$act_base" "$act_version")"

group "Build integration images" >&2
build_image runner "$runner_tag" "$images/runner.Dockerfile" "$runner_base"
build_image act "$act_tag" "$images/act.Dockerfile" "$act_base" "$act_version"
endgroup >&2

printf '%s\n%s\n' "$runner_tag" "$act_tag"
