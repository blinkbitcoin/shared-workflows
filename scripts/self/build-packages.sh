#!/usr/bin/env bash
# Builds every package under packages/ that has a build: a `build` script in its
# package.json. The package's own dependencies (TypeScript among them) are
# installed from its own lockfile, then its build writes dist/ from src/.
#
#   build-packages.sh [--root DIR] [--check]
#
# dist/ is committed. An app installs a package of this repository from git at
# a commit, and pnpm runs no build for a git dependency the app has not named
# as trusted, so the built code has to be in the tree. --check holds the
# committed copy to its source the way check-version-pins holds the generated
# version files: it rebuilds into the tree, then fails on any difference git
# sees under a package's dist/, a file changed, added or gone, and names the
# command that fixes it. --root names the repository (this one by default).
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
# shellcheck source=scripts/lib/common.sh
source "$here/../lib/common.sh"

root="$here/../.."
check=0
while [ "$#" -gt 0 ]; do
  case "$1" in
    --check) check=1 ;;
    --root)
      [ "$#" -ge 2 ] || die "build-packages.sh: --root needs a directory"
      root="$2"
      shift
      ;;
    *) die "build-packages.sh: unknown argument '$1' (usage: build-packages.sh [--root DIR] [--check])" ;;
  esac
  shift
done
root="$(cd "$root" && pwd)"
require_cmd pnpm node git

built=()
for manifest in "$root"/packages/*/package.json; do
  [ -f "$manifest" ] || continue
  directory="${manifest%/package.json}"
  package="${directory#"$root"/}"
  if ! package_json_has scripts build "$directory"; then continue; fi
  group "Build $package"
  pnpm --dir "$directory" install --frozen-lockfile || die "build-packages.sh: installing $package's dependencies from its lockfile failed"
  pnpm --dir "$directory" run build || die "build-packages.sh: $package's build failed; dist/ may now be partial (git restores it)"
  endgroup
  built+=("$package")
done
[ "${#built[@]}" -gt 0 ] || die "build-packages.sh: no package under $root/packages has a build script"
log "built: ${built[*]}"
[ "$check" = 1 ] || exit 0

stale=""
for package in "${built[@]}"; do
  changes="$(git -C "$root" status --porcelain --untracked-files=all -- "$package/dist")"
  [ -z "$changes" ] || stale+="$changes"$'\n'
done
if [ -n "$stale" ]; then
  printf '%s' "$stale" >&2
  die "a package's committed dist/ is not what its src/ builds (the files above): run 'make build-packages' and commit dist/ with the change to src/"
fi
log "every package's dist/ is what its src/ builds"
