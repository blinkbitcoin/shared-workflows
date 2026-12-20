#!/usr/bin/env bash
# Installs each package of this repository the two ways an app gets it, and
# uses it the way an app does: from git at a commit (`git+file://...#<commit>&path:
# /packages/<name>`, what an app's package.json names, here a local commit of
# the working tree) and from the tarball `pnpm pack` makes (what the registry
# serves). Offline: the commit is local and nothing comes from GitHub, and pnpm
# installs with --offline, from its store; --registry lets it fetch a dependency
# the store lacks from the registry instead (a package with dependencies of its
# own, on a machine that never installed them).
#
#   test-installed-packages.sh [--root DIR] [--keep] [--registry] [PACKAGE...]
#
# For each package with a `bin` or `exports` (every one under packages/, or the
# directory names given), into a scratch app of its own each time:
#   - every program the bin map names is executable in the commit, in the
#     tarball and in the installed copy, and answers --help with exit 0 and
#     some text. pnpm marks a program executable as it packs and installs it,
#     so an app runs one committed without the bit all the same; the commit is
#     checked because linking the package from a checkout changes the mode of
#     the file there;
#   - every subpath of the export map loads in Node: a module is imported, JSON
#     is imported as JSON, any other file must resolve to one that exists; a
#     module that fails only for an optional peer dependency the scratch app
#     does not have is reported as resolved, not loaded, and so is a subpath
#     test/fixtures/installed-packages/<directory>.host-only names (`SUBPATH
#     reason` per line): a file only its host loads, such as a Jest setup
#     file that needs Jest's globals;
#   - with test/fixtures/installed-packages/<directory>.mts present, that app
#     file is typechecked against the installed declarations with the package's
#     own TypeScript, and must fail with exactly one error, on the line marked
#     `// deliberate type error`: an error the types catch proves they are
#     there, and no other error proves the rest of the file reads them right.
#
# The commit comes from scripts/integration/snapshot.sh: the working tree as it
# is on disk, built beside the checkout, whose index and refs never change.
# --root names the repository (this one by default), --keep leaves the scratch
# directory in place and prints it. Exit 1 names every failure.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
# shellcheck source=scripts/lib/common.sh
source "$here/../lib/common.sh"

root="$here/../.."
keep=0
install_mode=--offline
packages=()
while [ "$#" -gt 0 ]; do
  case "$1" in
    --root)
      [ "$#" -ge 2 ] || die "test-installed-packages.sh: --root needs a directory"
      root="$2"
      shift
      ;;
    --keep) keep=1 ;;
    --registry) install_mode=--prefer-offline ;;
    -*) die "test-installed-packages.sh: unknown option '$1' (usage: test-installed-packages.sh [--root DIR] [--keep] [--registry] [PACKAGE...])" ;;
    *) packages+=("$1") ;;
  esac
  shift
done
root="$(cd "$root" && pwd -P)"
require_cmd pnpm node git tar

work="$(mktemp -d "${TMPDIR:-/tmp}/installed-packages.XXXXXX")"
work="$(cd "$work" && pwd -P)"
if [ "$keep" = 1 ]; then
  log "scratch directory: $work"
else
  # shellcheck disable=SC2016 # at_exit runs it later, as a trap would
  at_exit 'rm -rf "$work"'
fi

if [ "${#packages[@]}" -eq 0 ]; then
  for manifest in "$root"/packages/*/package.json; do
    [ -f "$manifest" ] || continue
    directory="${manifest%/package.json}"
    packages+=("${directory##*/}")
  done
fi
[ "${#packages[@]}" -gt 0 ] || die "test-installed-packages.sh: no package under $root/packages"

group "Commit the working tree"
commit="$(WORKFLOWS_INTEGRATION_REPOSITORY="$root" bash "$here/../integration/snapshot.sh" "$work/repos")" ||
  die "test-installed-packages.sh: the working tree could not be committed (scripts/integration/snapshot.sh)"
repository="$work/repos/blinkbitcoin/shared-workflows.git"
endgroup
log "commit: $commit"

# The package.json fields this script reads, as lines: `name NAME`, then
# `bin NAME TARGET` and `export SUBPATH TARGET` for each entry (a conditional
# export's `default`, else its `import`), then `peer NAME` for each optional peer.
manifest_lines() {
  # shellcheck disable=SC2016 # the single quotes hold JavaScript, not shell
  node -e '
    const pkg = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
    const out = [`name ${pkg.name}`];
    const bin = typeof pkg.bin === "string" ? { [pkg.name.split("/").pop()]: pkg.bin } : pkg.bin ?? {};
    for (const [name, target] of Object.entries(bin)) out.push(`bin ${name} ${target}`);
    for (const [subpath, target] of Object.entries(pkg.exports ?? {})) {
      const file = target === null || typeof target === "string" ? target : target.default ?? target.import ?? target.require;
      out.push(`export ${subpath} ${file}`);
    }
    for (const name of Object.keys(pkg.peerDependencies ?? {})) out.push(`peer ${name}`);
    console.log(out.join("\n"));' "$1"
}

failures=()
fail_check() { failures+=("$1"); printf '::error::%s\n' "$1" >&2; }

# check_install KIND APP: run, load and typecheck the package installed in APP.
check_install() {
  local kind="$1" app="$2" installed line name target result
  installed="$app/node_modules/$package_name"
  for line in "${bins[@]}"; do
    read -r name target <<< "$line"
    [ -x "$installed/$target" ] || fail_check "$package ($kind): the program $name ($target) is not installed as an executable file"
    if ! result="$(cd "$app" && "node_modules/.bin/$name" --help 2>&1)"; then
      fail_check "$package ($kind): $name --help exited non-zero: $(printf '%s' "$result" | sed -n 1,3p)"
    elif [ -z "$result" ]; then
      fail_check "$package ($kind): $name --help printed nothing"
    fi
  done
  if [ "${#exports[@]}" -gt 0 ]; then
    # shellcheck disable=SC2016 # the single quotes hold JavaScript, not shell
    result="$(cd "$app" && printf '%s\n' "${exports[@]}" | INSTALLED_PEERS="${peers[*]:-}" INSTALLED_NAME="$package_name" \
      INSTALLED_HOST_ONLY="$root/test/fixtures/installed-packages/$package.host-only" node --input-type=module -e '
      import { existsSync, readFileSync } from "node:fs";
      import { fileURLToPath } from "node:url";
      const peers = new Set(process.env.INSTALLED_PEERS.split(" ").filter(Boolean));
      const hostOnly = new Map(
        (existsSync(process.env.INSTALLED_HOST_ONLY) ? readFileSync(process.env.INSTALLED_HOST_ONLY, "utf8") : "")
          .split("\n")
          .filter((line) => line.trim() && !line.startsWith("#"))
          .map((line) => [line.split(" ")[0], line.slice(line.indexOf(" ") + 1)]),
      );
      const lines = readFileSync(0, "utf8").split("\n").filter(Boolean);
      let failed = 0;
      for (const line of lines) {
        const [, subpath, target] = line.split(" ");
        const specifier = subpath === "." ? process.env.INSTALLED_NAME : `${process.env.INSTALLED_NAME}/${subpath.slice(2)}`;
        let resolved;
        try {
          resolved = fileURLToPath(import.meta.resolve(specifier));
        } catch (error) {
          console.log(`FAIL ${subpath} -> ${target}: does not resolve (${error.code ?? error.message})`);
          failed++;
          continue;
        }
        if (!existsSync(resolved)) {
          console.log(`FAIL ${subpath} -> ${target}: resolves to ${resolved}, which is not installed`);
          failed++;
          continue;
        }
        if (hostOnly.has(subpath)) {
          console.log(`ok   ${subpath} resolved; only its host loads it: ${hostOnly.get(subpath)}`);
        } else if (/\.(mjs|cjs|js)$/.test(resolved)) {
          try {
            await import(specifier);
            console.log(`ok   ${subpath} loaded`);
          } catch (error) {
            const missing = /Cannot find (?:package|module) '\''([^'\'']+)'\''/.exec(error.message)?.[1];
            const peer = missing && [...peers].find((name) => missing === name || missing.startsWith(`${name}/`));
            if (peer) console.log(`ok   ${subpath} resolved; loading it needs the optional peer ${peer}`);
            else {
              console.log(`FAIL ${subpath} -> ${target}: does not load: ${error.message.split("\n")[0]}`);
              failed++;
            }
          }
        } else if (resolved.endsWith(".json")) {
          await import(specifier, { with: { type: "json" } });
          console.log(`ok   ${subpath} loaded as JSON`);
        } else {
          console.log(`ok   ${subpath} resolved`);
        }
      }
      process.exitCode = failed > 0 ? 1 : 0;')" || true
    printf '%s\n' "$result"
    while IFS= read -r line; do
      case "$line" in FAIL*) fail_check "$package ($kind): export ${line#FAIL }" ;; esac
    done <<< "$result"
  fi
  typecheck "$kind" "$app"
  check_declarations "$kind" "$app"
}

# check_declarations KIND APP: every declaration file the installed package
# ships typechecks on its own, strictly (skipLibCheck off), the way an app
# that does not skip library checks reads it. An error whose first quoted name
# is an optional peer the scratch app does not have (a module, a type
# reference, a namespace) is that peer's absence, not the package's fault, and
# is excused; any other error fails. TypeScript 7.1.1-rc and 7.1.2 wrote such a
# file for a JavaScript function whose options object has a name without a
# default: the parameter names it, the type leaves it out (TS2339).
check_declarations() {
  local kind="$1" app="$2" installed types_from tsc files output line quoted peer name excused=() count failed=0
  installed="$(cd "$app/node_modules/$package_name" && pwd -P)"
  files="$(cd "$installed" && find . -path ./node_modules -prune -o -type f \( -name '*.d.ts' -o -name '*.d.mts' -o -name '*.d.cts' \) -print | sed 's#^\./##' | env LC_ALL=C sort)"
  [ -n "$files" ] || return 0
  # A package with no TypeScript of its own (shard-runner: plain Node, its
  # declarations written by hand) is read with app-tooling's, the one
  # versions.json pins.
  types_from="$root/packages/$package"
  [ -x "$types_from/node_modules/.bin/tsc" ] || types_from="$root/packages/app-tooling"
  tsc="$types_from/node_modules/.bin/tsc"
  [ -x "$tsc" ] || { fail_check "$package ($kind): no TypeScript at $root/packages/$package/node_modules/.bin/tsc nor $tsc to typecheck the declarations with (make build-packages installs it)"; return 0; }
  count="$(wc -l <<< "$files" | tr -d ' ')"
  # shellcheck disable=SC2016 # the single quotes hold JavaScript, not shell
  node -e '
    const [out, dir, types, list] = process.argv.slice(1);
    const files = list.split("\n").filter(Boolean).map((file) => `${dir}/${file}`);
    const options = { strict: true, noEmit: true, skipLibCheck: false, module: "nodenext", moduleResolution: "nodenext", target: "es2024", types: ["node"], typeRoots: [types] };
    require("fs").writeFileSync(out, JSON.stringify({ compilerOptions: options, files }));' \
    "$app/tsconfig.declarations.json" "$installed" "$types_from/node_modules/@types" "$files"
  output="$(cd "$installed" && "$tsc" -p "$app/tsconfig.declarations.json" --pretty false 2>&1)" || true
  while IFS= read -r line; do
    case "$line" in *"error TS"*) ;; *) continue ;; esac
    quoted="$(sed -n "s/^[^']*'\([^']*\)'.*/\1/p" <<< "${line#*error TS}")"
    peer=""
    if [ -n "$quoted" ]; then
      for name in ${peers[@]+"${peers[@]}"}; do
        if [ "$quoted" = "$name" ] || [[ "$quoted" == "$name/"* ]]; then peer="$name"; break; fi
      done
    fi
    if [ -n "$peer" ]; then
      [[ " ${excused[*]:-} " == *" $peer "* ]] || excused+=("$peer")
    else
      fail_check "$package ($kind): declaration $line"
      failed=$((failed + 1))
    fi
  done <<< "$output"
  if [ "$failed" -gt 0 ]; then
    return 0
  elif [ -n "${excused[*]:-}" ]; then
    log "ok   $count declaration files typecheck on their own; excused, as naming an optional peer the app does not have: ${excused[*]}"
  else
    log "ok   $count declaration files typecheck on their own"
  fi
}

# typecheck KIND APP: the package's app file against the installed declarations.
typecheck() {
  local kind="$1" app="$2" probe="$root/test/fixtures/installed-packages/$package.mts" tsc deliberate errors count
  [ -f "$probe" ] || return 0
  tsc="$root/packages/$package/node_modules/.bin/tsc"
  [ -x "$tsc" ] || { fail_check "$package ($kind): no TypeScript at $tsc to typecheck with (make build-packages installs it)"; return 0; }
  cp "$probe" "$app/app.mts"
  deliberate="$(awk '/\/\/ deliberate type error/ { print NR; exit }' "$app/app.mts")"
  [ -n "$deliberate" ] || { fail_check "$package: $probe has no line marked // deliberate type error"; return 0; }
  printf '{ "compilerOptions": { "strict": true, "noEmit": true, "module": "nodenext", "moduleResolution": "nodenext", "target": "es2024", "skipLibCheck": true, "types": ["node"], "typeRoots": ["%s"] }, "files": ["app.mts"] }\n' \
    "$root/packages/$package/node_modules/@types" > "$app/tsconfig.json"
  errors="$(cd "$app" && "$tsc" -p tsconfig.json 2>&1)" && {
    fail_check "$package ($kind): the deliberate type error on app.mts line $deliberate was not caught: the declarations are missing or say nothing"
    return 0
  }
  count="$(grep -c 'error TS' <<< "$errors" || true)"
  if [ "$count" != 1 ] || ! grep -q "^app\.mts($deliberate," <<< "$errors"; then
    fail_check "$package ($kind): the typecheck should fail on app.mts line $deliberate alone, and said: $errors"
  else
    log "ok   typecheck caught the deliberate error: $(grep 'error TS' <<< "$errors")"
  fi
}

for package in "${packages[@]}"; do
  directory="$root/packages/$package"
  [ -f "$directory/package.json" ] || die "test-installed-packages.sh: no package.json in packages/$package"
  lines="$(manifest_lines "$directory/package.json")" || die "test-installed-packages.sh: packages/$package/package.json could not be read"
  package_name=""
  bins=()
  exports=()
  peers=()
  while IFS= read -r line; do
    read -r word rest <<< "$line"
    case "$word" in
      name) package_name="$rest" ;;
      bin) bins+=("$rest") ;;
      export) exports+=("$line") ;;
      peer) peers+=("$rest") ;;
    esac
  done <<< "$lines"
  if [ "${#bins[@]}" -eq 0 ] && [ "${#exports[@]}" -eq 0 ]; then
    log "packages/$package has no bin and no exports: nothing an app installs it for"
    continue
  fi

  for line in "${bins[@]}"; do
    read -r name target <<< "$line"
    mode="$(git -C "$repository" ls-tree "$commit" -- "packages/$package/${target#./}" | cut -d' ' -f1)"
    case "$mode" in
      100755) ;;
      "") fail_check "$package (commit): the program $name ($target) is not in the commit" ;;
      *) fail_check "$package (commit): the program $name ($target) is committed without its executable bit (mode $mode): chmod +x it and commit the mode" ;;
    esac
  done

  group "Pack packages/$package"
  mkdir -p "$work/packs/$package"
  (cd "$directory" && pnpm pack --pack-destination "$work/packs/$package" >/dev/null) || die "test-installed-packages.sh: pnpm pack failed in packages/$package"
  tarball="$(find "$work/packs/$package" -name '*.tgz' | sed -n 1p)"
  [ -n "$tarball" ] || die "test-installed-packages.sh: pnpm pack wrote no tarball for packages/$package"
  listing="$(tar -tvzf "$tarball")" || die "test-installed-packages.sh: the tarball pnpm pack wrote for packages/$package could not be listed: $tarball"
  for line in "${bins[@]}"; do
    read -r name target <<< "$line"
    mode="$(awk -v file="package/${target#./}" '$NF == file { print $1 }' <<< "$listing")"
    case "$mode" in
      "") fail_check "$package (tarball): the program $name ($target) is not in the tarball" ;;
      -rwx*) ;;
      *) fail_check "$package (tarball): the program $name ($target) is packed without its executable bit ($mode)" ;;
    esac
  done
  endgroup

  for kind in git tarball; do
    app="$work/apps/$package-$kind"
    mkdir -p "$app"
    if [ "$kind" = git ]; then
      source_spec="git+file://$repository#$commit&path:/packages/$package"
    else
      source_spec="file:$tarball"
    fi
    printf '{ "name": "scratch-app", "private": true, "type": "module", "dependencies": { "%s": "%s" } }\n' "$package_name" "$source_spec" > "$app/package.json"
    group "Install packages/$package from the $kind"
    if ! (cd "$app" && pnpm install "$install_mode" > install.log 2>&1); then
      sed -n 1,40p "$app/install.log" >&2
      fail_check "$package ($kind): pnpm install $install_mode failed (log above)"
      endgroup
      continue
    fi
    endgroup
    group "Use packages/$package installed from the $kind"
    check_install "$kind" "$app"
    endgroup
  done
done

if [ "${#failures[@]}" -gt 0 ]; then
  printf '%s failure(s):\n' "${#failures[@]}" >&2
  printf '  %s\n' "${failures[@]}" >&2
  exit 1
fi
log "every package installs from git and from its tarball, and runs, loads and typechecks as an app uses it"
exit
