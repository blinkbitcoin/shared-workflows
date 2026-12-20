#!/usr/bin/env bats
# Every assertion ends in `|| fail "..."` - see test_helper.bash.
#
# scripts/self/test-installed-packages.sh against a repository of its own in
# $BATS_TEST_TMPDIR holding one small package, @example/tiny: a program, a
# typed module, a JSON file, a YAML file, a module that needs an optional peer
# and a file only a host loads. The real pnpm installs it offline, from a local
# commit and from its tarball, into a pnpm store of the test's own; the real
# TypeScript typechecks the app file. Nothing reaches the network.

load test_helper

SCRIPT="$REPO_ROOT/scripts/self/test-installed-packages.sh"

setup() {
  require_cmd node pnpm git tar
  [ -x "$REPO_ROOT/packages/app-tooling/node_modules/.bin/tsc" ] \
    || fail "no TypeScript in packages/app-tooling/node_modules: run 'make build-packages' first"
  export npm_config_store_dir="$BATS_TEST_TMPDIR/store" npm_config_cache="$BATS_TEST_TMPDIR/cache"
  repo="$BATS_TEST_TMPDIR/repo"
  package="$repo/packages/tiny"
  mkdir -p "$package/dist/bin" "$package/node_modules/.bin" "$repo/test/fixtures/installed-packages"
  printf 'node_modules/\n' > "$repo/.gitignore"
  cat > "$package/package.json" <<'JSON'
{
  "name": "@example/tiny",
  "version": "1.0.0",
  "type": "module",
  "bin": { "tiny": "./dist/bin/tiny.mjs" },
  "exports": {
    ".": { "types": "./dist/index.d.mts", "default": "./dist/index.mjs" },
    "./data.json": "./data.json",
    "./config.yml": "./config.yml",
    "./needs-peer": "./dist/needs-peer.mjs",
    "./host": "./dist/host.cjs",
    "./package.json": "./package.json"
  },
  "peerDependencies": { "some-peer": "*" },
  "peerDependenciesMeta": { "some-peer": { "optional": true } },
  "files": ["dist", "data.json", "config.yml"]
}
JSON
  printf 'export function greet(name) {\n  return `hi ${name}`;\n}\n' > "$package/dist/index.mjs"
  printf 'export declare function greet(name: string): string;\n' > "$package/dist/index.d.mts"
  printf '#!/usr/bin/env node\nconsole.log("tiny: says hi");\n' > "$package/dist/bin/tiny.mjs"
  chmod +x "$package/dist/bin/tiny.mjs"
  printf "import 'some-peer';\n" > "$package/dist/needs-peer.mjs"
  printf '/// <reference types="some-peer" />\nimport type { Thing } from '"'"'some-peer'"'"';\nexport declare const thing: Thing;\n' > "$package/dist/needs-peer.d.mts"
  printf 'jestOnly.fn();\n' > "$package/dist/host.cjs"
  printf '{ "a": 1 }\n' > "$package/data.json"
  printf 'a: 1\n' > "$package/config.yml"
  ln -s "$REPO_ROOT/packages/app-tooling/node_modules/.bin/tsc" "$package/node_modules/.bin/tsc"
  ln -s "$REPO_ROOT/packages/app-tooling/node_modules/@types" "$package/node_modules/@types"
  cat > "$repo/test/fixtures/installed-packages/tiny.mts" <<'TS'
import { greet } from '@example/tiny';

export const said: string = greet('a');
export const wrong: number = greet('b'); // deliberate type error
TS
  printf '# why\n./host a file only its host loads\n' > "$repo/test/fixtures/installed-packages/tiny.host-only"
  git -C "$repo" init -q
  git -C "$repo" add -A
  git -C "$repo" -c user.name=t -c user.email=t@example.invalid commit -q -m init
}

@test "a package installs from the commit and the tarball, and its program, exports and types work as an app uses them" {
  run bash "$SCRIPT" --root "$repo"
  [ "$status" -eq 0 ] || fail "status $status: $output"
  for kind in git tarball; do
    traced "$output" "Install packages/tiny from the $kind" || fail "no timed install from the $kind: $output"
    traced "$output" "Use packages/tiny installed from the $kind" || fail "no timed use of the $kind install: $output"
  done
  traced "$output" "Commit the working tree" || fail "the commit is not timed: $output"
  [[ "$output" == *"ok   . loaded"* ]] || fail "the main module was not loaded: $output"
  [[ "$output" == *"ok   ./data.json loaded as JSON"* ]] || fail "the JSON was not loaded: $output"
  [[ "$output" == *"ok   ./config.yml resolved"* ]] || fail "the YAML was not resolved: $output"
  [[ "$output" == *"ok   ./needs-peer resolved; loading it needs the optional peer some-peer"* ]] || fail "the peer case: $output"
  [[ "$output" == *"ok   ./host resolved; only its host loads it: a file only its host loads"* ]] || fail "the host-only case: $output"
  [[ "$output" == *"ok   typecheck caught the deliberate error: app.mts(4,14): error TS2322"* ]] || fail "the typecheck: $output"
  [[ "$output" == *"ok   2 declaration files typecheck on their own; excused, as naming an optional peer the app does not have: some-peer"* ]] \
    || fail "the declarations were not checked, or the peer's absence was not excused: $output"
  [[ "$output" == *"every package installs from git and from its tarball"* ]] || fail "no verdict: $output"
}

@test "a declaration file that fails its own typecheck fails, naming the file and the error, from the commit and the tarball" {
  # What TypeScript 7.1.1-rc and 7.1.2 write for a JavaScript function whose
  # options object has a name without a default: the parameter names x, the
  # type leaves it out, and the file contradicts itself.
  printf 'export declare function f(a: any, { x, y }?: {\n    y?: number | undefined;\n}): any[];\n' > "$package/dist/options.d.mts"
  run bash "$SCRIPT" --root "$repo"
  [ "$status" -eq 1 ] || fail "status $status: $output"
  [[ "$output" == *"tiny (git): declaration dist/options.d.mts(1,37): error TS2339"* ]] || fail "git: $output"
  [[ "$output" == *"tiny (tarball): declaration dist/options.d.mts(1,37): error TS2339"* ]] || fail "tarball: $output"
  [[ "$output" != *"declaration files typecheck on their own"* ]] || fail "a failed check also said the declarations typecheck: $output"
}

@test "an export that points at a file the package does not have fails, from the commit and the tarball" {
  sed -i.bak 's#"./data.json": "./data.json"#"./data.json": "./moved.json"#' "$package/package.json"
  run bash "$SCRIPT" --root "$repo"
  [ "$status" -eq 1 ] || fail "status $status: $output"
  [[ "$output" == *"tiny (git): export ./data.json -> ./moved.json: resolves to"*"which is not installed"* ]] || fail "git: $output"
  [[ "$output" == *"tiny (tarball): export ./data.json -> ./moved.json: resolves to"*"which is not installed"* ]] || fail "tarball: $output"
}

@test "a program committed without its executable bit fails, naming the fix" {
  chmod -x "$package/dist/bin/tiny.mjs"
  run bash "$SCRIPT" --root "$repo"
  [ "$status" -eq 1 ] || fail "status $status: $output"
  [[ "$output" == *"tiny (commit): the program tiny (./dist/bin/tiny.mjs) is committed without its executable bit (mode 100644): chmod +x it and commit the mode"* ]] \
    || fail "$output"
}

@test "a program missing from the package fails in the commit and the tarball" {
  rm "$package/dist/bin/tiny.mjs"
  run bash "$SCRIPT" --root "$repo"
  [ "$status" -eq 1 ] || fail "status $status: $output"
  [[ "$output" == *"tiny (commit): the program tiny (./dist/bin/tiny.mjs) is not in the commit"* ]] || fail "commit: $output"
  [[ "$output" == *"tiny (tarball): the program tiny (./dist/bin/tiny.mjs) is not in the tarball"* ]] || fail "tarball: $output"
  [[ "$output" == *"tiny (git): the program tiny (./dist/bin/tiny.mjs) is not installed as an executable file"* ]] || fail "installed: $output"
}

@test "a program whose --help fails, or prints nothing, fails" {
  printf '#!/usr/bin/env node\nprocess.exit(3);\n' > "$package/dist/bin/tiny.mjs"
  run bash "$SCRIPT" --root "$repo"
  [ "$status" -eq 1 ] || fail "exit: status $status: $output"
  [[ "$output" == *"tiny (git): tiny --help exited non-zero"* ]] || fail "exit: $output"
  printf '#!/usr/bin/env node\n' > "$package/dist/bin/tiny.mjs"
  run bash "$SCRIPT" --root "$repo"
  [ "$status" -eq 1 ] || fail "silent: status $status: $output"
  [[ "$output" == *"tiny (tarball): tiny --help printed nothing"* ]] || fail "silent: $output"
}

@test "a module that fails to load for a reason other than an optional peer fails" {
  printf "import 'another-package';\n" > "$package/dist/needs-peer.mjs"
  printf '# no host-only subpaths\n' > "$repo/test/fixtures/installed-packages/tiny.host-only"
  run bash "$SCRIPT" --root "$repo"
  [ "$status" -eq 1 ] || fail "status $status: $output"
  [[ "$output" == *"tiny (git): export ./needs-peer -> ./dist/needs-peer.mjs: does not load: Cannot find package 'another-package'"* ]] || fail "not a peer: $output"
  [[ "$output" == *"tiny (git): export ./host -> ./dist/host.cjs: does not load: jestOnly is not defined"* ]] || fail "host file: $output"
}

@test "an export the package does not declare at all fails to resolve" {
  rm "$repo/test/fixtures/installed-packages/tiny.host-only"
  sed -i.bak 's#"./host": "./dist/host.cjs",#"./host": "./dist/host.cjs", "./private/x": null,#' "$package/package.json"
  run bash "$SCRIPT" --root "$repo"
  [ "$status" -eq 1 ] || fail "status $status: $output"
  [[ "$output" == *"tiny (git): export ./private/x -> null: does not resolve (ERR_PACKAGE_PATH_NOT_EXPORTED)"* ]] || fail "$output"
}

@test "types that do not catch the deliberate error fail, and so do types that raise any other error" {
  printf 'export declare function greet(name: string): any;\n' > "$package/dist/index.d.mts"
  run bash "$SCRIPT" --root "$repo"
  [ "$status" -eq 1 ] || fail "uncaught: status $status: $output"
  [[ "$output" == *"tiny (git): the deliberate type error on app.mts line 4 was not caught"* ]] || fail "uncaught: $output"
  rm "$package/dist/index.d.mts"
  run bash "$SCRIPT" --root "$repo"
  [ "$status" -eq 1 ] || fail "no declarations: status $status: $output"
  [[ "$output" == *"tiny (git): the typecheck should fail on app.mts line 4 alone, and said:"*"TS7016"* ]] || fail "no declarations: $output"
}

@test "an app file with no marked line, or a package without TypeScript, cannot be typechecked and fails" {
  printf "export const x = 1;\n" > "$repo/test/fixtures/installed-packages/tiny.mts"
  run bash "$SCRIPT" --root "$repo"
  [ "$status" -eq 1 ] || fail "no marker: status $status: $output"
  [[ "$output" == *"has no line marked // deliberate type error"* ]] || fail "no marker: $output"
  rm "$package/node_modules/.bin/tsc"
  run bash "$SCRIPT" --root "$repo"
  [ "$status" -eq 1 ] || fail "no tsc: status $status: $output"
  [[ "$output" == *"tiny (git): no TypeScript at "*"/repo/packages/tiny/node_modules/.bin/tsc to typecheck with"* ]] || fail "no tsc: $output"
}

@test "without an app file the package is installed, run and loaded, and not typechecked" {
  rm "$repo/test/fixtures/installed-packages/tiny.mts"
  run bash "$SCRIPT" --root "$repo" tiny
  [ "$status" -eq 0 ] || fail "status $status: $output"
  [[ "$output" != *"ok   typecheck"* ]] || fail "it typechecked: $output"
}

@test "an install that fails offline is named with its log" {
  sed -i.bak 's#"files":#"dependencies": { "not-in-any-store": "1.0.0" }, "files":#' "$package/package.json"
  run bash "$SCRIPT" --root "$repo"
  [ "$status" -eq 1 ] || fail "status $status: $output"
  [[ "$output" == *"tiny (git): pnpm install --offline failed (log above)"* ]] || fail "$output"
}

@test "a package with no program and no exports is left alone; --keep keeps the scratch directory" {
  mkdir -p "$repo/packages/plain"
  printf '{ "name": "plain" }\n' > "$repo/packages/plain/package.json"
  run bash "$SCRIPT" --root "$repo" --keep plain
  [ "$status" -eq 0 ] || fail "status $status: $output"
  [[ "$output" == *"packages/plain has no bin and no exports"* ]] || fail "$output"
  kept="$(sed -n 's/^scratch directory: //p' <<< "$output")"
  [ -n "$kept" ] && [ -d "$kept/repos" ] || fail "the scratch directory was not kept: $output"
  rm -rf "$kept"
}

@test "usage errors: an unknown option, --root without a directory, a package that is not there, a repository with none" {
  run bash "$SCRIPT" --nope
  [ "$status" -eq 1 ] && [[ "$output" == *"unknown option '--nope'"* ]] || fail "unknown: $output"
  run bash "$SCRIPT" --root
  [ "$status" -eq 1 ] && [[ "$output" == *"--root needs a directory"* ]] || fail "--root: $output"
  run bash "$SCRIPT" --root "$repo" absent
  [ "$status" -eq 1 ] && [[ "$output" == *"no package.json in packages/absent"* ]] || fail "absent: $output"
  rm -r "$repo/packages"
  run bash "$SCRIPT" --root "$repo"
  [ "$status" -eq 1 ] && [[ "$output" == *"no package under "*"/repo/packages"* ]] || fail "none: $output"
}

@test "--registry lets pnpm reach the registry for what the store lacks; the default never does" {
  stub_cmd pnpm 'case "$1" in
  install) printf "%s\n" "$2" > "$PWD/mode" ;;
  pack) mkdir -p "$3/tree/package" && tar -czf "$3/tiny.tgz" -C "$3/tree" package ;;
esac'
  rm "$repo/test/fixtures/installed-packages/tiny.mts"
  run bash "$SCRIPT" --root "$repo" --keep --registry tiny
  kept="$(sed -n 's/^scratch directory: //p' <<< "$output")"
  [ "$(cat "$kept/apps/tiny-git/mode")" = "--prefer-offline" ] || fail "with --registry: $(cat "$kept/apps/tiny-git/mode")"
  rm -rf "$kept"
  run bash "$SCRIPT" --root "$repo" --keep tiny
  kept="$(sed -n 's/^scratch directory: //p' <<< "$output")"
  [ "$(cat "$kept/apps/tiny-git/mode")" = "--offline" ] || fail "by default: $(cat "$kept/apps/tiny-git/mode")"
  rm -rf "$kept"
}

@test "a working tree that cannot be committed, or a pack that fails, writes nothing or writes no tarball, stops it" {
  mkdir -p "$BATS_TEST_TMPDIR/not-a-repository/packages"
  cp -R "$package" "$BATS_TEST_TMPDIR/not-a-repository/packages/"
  run bash "$SCRIPT" --root "$BATS_TEST_TMPDIR/not-a-repository"
  [ "$status" -eq 1 ] || fail "not a repository: status $status: $output"
  [[ "$output" == *"the working tree could not be committed"* ]] || fail "not a repository: $output"
  stub_cmd pnpm 'case "$1" in pack) exit 1 ;; esac'
  run bash "$SCRIPT" --root "$repo" tiny
  [ "$status" -eq 1 ] && [[ "$output" == *"pnpm pack failed in packages/tiny"* ]] || fail "pack failed: $output"
  stub_cmd pnpm 'exit 0'
  run bash "$SCRIPT" --root "$repo" tiny
  [ "$status" -eq 1 ] && [[ "$output" == *"pnpm pack wrote no tarball for packages/tiny"* ]] || fail "no tarball: $output"
  stub_cmd pnpm 'case "$1" in pack) printf "not a tarball" > "$3/tiny.tgz" ;; esac'
  run bash "$SCRIPT" --root "$repo" tiny
  [ "$status" -eq 1 ] && [[ "$output" == *"the tarball pnpm pack wrote for packages/tiny could not be listed"* ]] || fail "not a tarball: $output"
}

@test "a package without TypeScript of its own has its declarations read with app-tooling's, the one versions.json pins" {
  rm "$repo/test/fixtures/installed-packages/tiny.mts" "$package/node_modules/.bin/tsc" "$package/node_modules/@types"
  mkdir -p "$repo/packages/app-tooling/node_modules/.bin"
  ln -s "$REPO_ROOT/packages/app-tooling/node_modules/.bin/tsc" "$repo/packages/app-tooling/node_modules/.bin/tsc"
  ln -s "$REPO_ROOT/packages/app-tooling/node_modules/@types" "$repo/packages/app-tooling/node_modules/@types"
  run bash "$SCRIPT" --root "$repo" tiny
  [ "$status" -eq 0 ] || fail "status $status: $output"
  [[ "$output" == *"ok   2 declaration files typecheck on their own"* ]] || fail "the declarations were not checked: $output"
}

@test "with no TypeScript of its own and none in app-tooling, a package's declarations cannot be checked and fail" {
  rm "$repo/test/fixtures/installed-packages/tiny.mts" "$package/node_modules/.bin/tsc"
  run bash "$SCRIPT" --root "$repo" tiny
  [ "$status" -eq 1 ] || fail "status $status: $output"
  [[ "$output" == *"tiny (git): no TypeScript at "*"/repo/packages/tiny/node_modules/.bin/tsc nor "*"/repo/packages/app-tooling/node_modules/.bin/tsc to typecheck the declarations with"* ]] || fail "$output"
}
