#!/usr/bin/env bats
# The boundary where a consumer's repository does not provide something this
# family needs, and what the reader is told about it.
#
# `die` is right for a failure whose fix is obvious from the message, and most
# of the ~140 in this repo are exactly that. The scripts below are the other
# kind: every one of them can only fail because the calling repository is
# missing a file or a script, the reader is often adopting these workflows and
# has never seen this repo, and the fix is something they have to write. Those
# get `die_fix`, which carries the remediation and a link to the contract.
#
# What each of those scripts says and when is in its own test file
# (toolchain-preflight.bats, require-inputs.bats, run-script.bats,
# pnpm-install.bats); the cases here hold the boundary as a whole, and where
# the workflows run the checks.

load test_helper

# Scripts whose failures are all contract failures. A `die` here would be a
# message that says what is wrong and leaves the reader to guess the rest.
CONTRACT_BOUNDARY=(
  scripts/checks/run-script.sh
  scripts/ci/toolchain-preflight.sh
  scripts/ci/pnpm-install.sh
  scripts/release/require-inputs.sh
)
# The same list, for the node cases below: they read it from process.env.
BOUNDARY="${CONTRACT_BOUNDARY[*]}"
export BOUNDARY

@test "every failure at a contract boundary carries a fix" {
  local offenders=""
  for rel in "${CONTRACT_BOUNDARY[@]}"; do
    local f="$REPO_ROOT/$rel"
    [ -f "$f" ] || fail "the boundary list names a script that does not exist: $rel"
    # A bare `die` in one of these is the thing this case exists to catch.
    if grep -qE '(^|[^_[:alnum:]])die[[:space:]]+"' "$f"; then
      offenders="$offenders $rel"
    fi
  done
  [ -z "$offenders" ] || fail "these contract-boundary scripts still use bare die:$offenders"
}

@test "every script that links the consumer guide points at an anchor it has" {
  # A link to an anchor that does not exist is worse than no link: it reads as
  # an answer and lands on the top of a 1700-line document. No list of scripts
  # to keep: this finds every die_fix call (its third argument, quoted or bare,
  # on the call's last line) and every literal consumer-guide.md#anchor link in
  # the shell and Node files under scripts/ and the package's bin/ and lib/.
  run node -e '
    const fs = require("fs");
    const path = require("path");
    const root = process.env.REPO_ROOT;
    const guide = fs.readFileSync(`${root}/docs/consumer-guide.md`, "utf8");
    const anchors = new Set(
      [...guide.matchAll(/^#+ (.+)$/gm)].map(([, h]) =>
        h.toLowerCase().replace(/[^\w\s-]/g, "").trim().replace(/\s/g, "-"),
      ),
    );
    const files = [];
    const walk = (dir) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/\.(sh|mjs|mts)$/.test(entry.name) && !/\.(test\.mjs|d\.mts)$/.test(entry.name)) files.push(full);
      }
    };
    for (const dir of ["scripts", "packages/app-tooling/src", "packages/app-tooling/lib"]) walk(`${root}/${dir}`);
    // A die_fix call is its line plus the lines its backslashes continue; its
    // anchor is the last word when that word is a lone quoted or bare name.
    const lastWord = /(?:^|\s)(?:"([a-z0-9-]+)"|\x27([a-z0-9-]+)\x27|([a-z0-9-]+))$/;
    const checked = [];
    const bad = [];
    const check = (rel, anchor) => {
      checked.push(anchor);
      if (!anchors.has(anchor)) bad.push(`${rel} -> #${anchor}`);
    };
    for (const file of files) {
      const rel = path.relative(root, file);
      const lines = fs.readFileSync(file, "utf8").split("\n");
      for (let i = 0; i < lines.length; i++) {
        for (const [, anchor] of lines[i].matchAll(/consumer-guide\.md#([a-z0-9-]+)/g)) check(rel, anchor);
        if (!/(^|[^_\w])die_fix(\s|$)/.test(lines[i]) || /^\s*(#|die_fix\(\))/.test(lines[i])) continue;
        let call = lines[i];
        while (call.trimEnd().endsWith("\\") && i + 1 < lines.length) call = `${call.trimEnd().slice(0, -1)} ${lines[++i]}`;
        const end = call.replace(/\s*(;;|;|\}|\)|\|\|.*)\s*$/, "").trimEnd();
        const word = lastWord.exec(end);
        if (word) check(rel, word[1] ?? word[2] ?? word[3]);
      }
    }
    // The scan must have found the calls it exists for: an empty result would
    // pass for a broken pattern.
    if (checked.length < 20) throw new Error(`only ${checked.length} guide anchors found in scripts; the scan is broken`);
    if (bad.length > 0) throw new Error(`anchors the guide does not have: ${bad.join(", ")}`);
  '
  [ "$status" -eq 0 ] || fail "$output"
}

@test "the setup action checks the toolchain before mise-action, not after" {
  # After mise-action is too late to be useful: with no config it installs
  # nothing and succeeds, so the first symptom is two steps further on.
  run node -e '
    const text = require("fs").readFileSync(`${process.env.REPO_ROOT}/.github/actions/setup/action.yml`, "utf8");
    const preflight = text.indexOf("toolchain-preflight.sh");
    const mise = text.indexOf("jdx/mise-action");
    if (preflight === -1) throw new Error("the setup action does not run the toolchain preflight");
    if (preflight > mise) throw new Error("the preflight runs after mise-action, which is too late to explain anything");
  '
  [ "$status" -eq 0 ] || fail "$output"
}

@test "an unrecognised lockfile shape is fatal, not a silently wrong cache key" {
  # Every query in native-hash.sh is .importers["."], which is lockfile v9. On
  # an older one those return nothing and `// {}` makes that an empty list with
  # no error: the key stops tracking dependency versions and a native bump
  # silently restores a stale build.
  local root="$BATS_TEST_TMPDIR/repo"
  mkdir -p "$root"
  printf 'lockfileVersion: "5.4"\ndependencies:\n  expo:\n    version: 54.0.0\n' > "$root/pnpm-lock.yaml"
  run bash "$REPO_ROOT/scripts/ci/native-hash.sh" "$root"
  [ "$status" -eq 1 ] || fail "a lockfile this cannot read must fail, not hash nothing: $output"
  contains "$output" 'importers' || fail "the message does not name the shape it wanted: $output"
}

@test "every lane workflow checks its inputs before it installs or builds anything" {
  run node -e '
    const fs = require("fs");
    const root = process.env.REPO_ROOT;
    const bad = [];
    for (const name of ["build-ios", "build-android", "publish-store"]) {
      const text = fs.readFileSync(`${root}/.github/workflows/${name}.yml`, "utf8");
      const check = text.indexOf("require-inputs.sh");
      if (check === -1) { bad.push(`${name}: no lane-input check`); continue; }
      // Every expensive thing in these jobs comes through the setup action or a
      // prebuild; both must be downstream of the check.
      for (const marker of ["actions/setup", "prebuild.sh", "pods.sh"]) {
        const at = text.indexOf(marker);
        if (at !== -1 && at < check) bad.push(`${name}: ${marker} runs before the lane-input check`);
      }
    }
    if (bad.length > 0) throw new Error(bad.join("; "));
  '
  [ "$status" -eq 0 ] || fail "$output"
}

@test "check-code-scanning.yml scans with the resolved configuration, never the consumer's path directly" {
  # codeql-action/init fails outright on a path it cannot read, and this
  # workflow is informational by design - a caller must not make it required.
  # So init reads the file the resolver wrote (the family's defaults with the
  # consumer's file merged over them, present or not), after the step that
  # writes it, and the shared-workflows checkout it needs stays out of the
  # database because the defaults ignore .workflows.
  run node -e '
    const text = require("fs").readFileSync(`${process.env.REPO_ROOT}/.github/workflows/check-code-scanning.yml`, "utf8");
    const scan = text.slice(text.indexOf("  code-scanning:"));
    const resolve = scan.indexOf("resolve-code-scanning-config.sh");
    const init = scan.indexOf("github/codeql-action/init@");
    if (resolve === -1 || init === -1 || resolve > init) throw new Error("the configuration is not resolved before codeql-action/init");
    if (!/config-file: \.\/\.codeql-config\.yml/.test(scan)) throw new Error("codeql-action/init does not read the resolved file");
    if (/hashFiles\(inputs\.configuration-file\)/.test(scan)) throw new Error("the consumer path is passed to init directly again");
  '
  [ "$status" -eq 0 ] || fail "$output"
}

@test "a build-info record that is not JSON names the file instead of a stack trace" {
  local dir="$BATS_TEST_TMPDIR/assets"
  mkdir -p "$dir"
  printf 'not json{' > "$dir/build-info.json"
  printf '{"artifacts":{"apkSha256":"aa"}}' > "$dir/build-info.android.json"
  run bash "$REPO_ROOT/scripts/release/merge-build-info.sh" "$dir"
  [ "$status" -ne 0 ] || fail "a malformed record must fail: $output"
  contains "$output" "is not readable as JSON" || fail "$output"
  not_contains "$output" "node:internal" || fail "a stack trace leaked: $output"
}
