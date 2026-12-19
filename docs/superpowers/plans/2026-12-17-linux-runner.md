# Self-hosted Linux runners Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `setup-linux-runner HOST URL [--mode host|container]` sets up self-hosted Linux GitHub runners with the macOS setup's features, on one shared core.

**Architecture:** `scripts/runner/` keeps one driver (`host-setup.sh`), one laptop side (`remote-setup.sh`), one set of job hooks (`job-cleanup.sh`) and one host adapter; what differs per operating system lives in `platform/macos.sh` and `platform/linux.sh`, sourced by `host-setup.sh` from `uname -s`. Linux adds a `container` adapter (a Docker container per job, just-in-time registration through `github-app.sh`). Tart's internals do not change.

**Tech Stack:** bash (strict, shellcheck), bats with `stub_cmd`/`as_fakes`, systemd, Docker Engine (`docker.io`), Node (`node:test`) for the package bin, GitHub Actions YAML.

**Spec:** `docs/superpowers/specs/2026-12-17-linux-runner-design.md`

## Global Constraints

- Everything in `AGENTS.md`: one bats file per script covering every exit path, `stub_cmd`/`as_fakes` fakes, every assertion ends in `|| fail "..."`, `require_cmd` for pinned tools, `require_env`/`require_uint`, `group`/`endgroup` around long phases, shellcheck clean under `set -euo pipefail`, package code at 100% lines, branches and functions.
- Pins only in `packages/app-tooling/versions.json`, rendered with `node scripts/self/render-versions.mjs --write`; dependency age: patch 1 day, minor or major 7 days; development tools at most 90 days old, runtime at most 30.
- Every new or moved file under `scripts/runner/` gets its line in `scripts/self/package-copies.sh` and `test/package-copies.bats`, and `scripts/self/package-copies.sh --write` refreshes `packages/app-tooling/runner/`.
- No organisation-specific names in names, paths, labels or defaults.
- The macOS tests (`test/runner-*.bats` today) pass with no change beyond moved paths and renamed token variables. A changed expected output there is a stop-and-rule.
- No change to `scripts/runner/tart/slot.sh`, `image-build.sh`, `vm-provision.sh`, `runner.pkr.hcl` or `disk-clean.sh` beyond a moved helper's path.
- Linux defaults: state `~/.linux-runner`, label `linux-runner`, ship directory `~/linux-runner`. macOS keeps `~/.macos-runner`, `macos-runner`, `~/macos-runner`.
- Token variables over ssh: `LC_RUNNER_REGISTRATION_TOKEN`, `LC_RUNNER_REMOVAL_TOKEN`.
- Host mode, runner `i`: `ANDROID_AVD_HOME=<RUNNER_HOME>/<i>/avd`, `ANDROID_ADB_SERVER_PORT=5037 + 10*(i-1)`, `WORKFLOWS_EMULATOR_PORT=5554 + 10*(i-1)`.
- Container jobs: `--device /dev/kvm --group-add <kvm gid> --security-opt no-new-privileges --cap-drop ALL`, non-root, no Docker socket, no `--privileged`; the just-in-time configuration only on stdin.
- Commits are conventional with scopes from `commitlint.config.mjs` (`ci`, `e2e`, `app-tooling`, `docs`, `test`, `workflows`, ...). Commit by path.
- Targeted tests per task (`mise exec -- bats test/<file>.bats`); `make check` once per PR, at its end.

## Review Focus

1. A machine whose `uname -s` does not match the command (`setup-linux-runner` at a Mac): refused before shipping, naming the right command. Pinned in Task 8.
2. Asking for `tart` on Linux or `container` on macOS: refused before any change, naming the platform's modes. Pinned in Task 4.
3. Two host-mode runners on Linux running Android E2E at once: different adb server, emulator and Metro ports and virtual device homes. Pinned in Task 11 (`.env` values for runners 1 and 3) and Task 12 (the port output).
4. The just-in-time configuration leaking into `docker inspect` or `ps`: never an argument or `-e`. Pinned in Task 17 (the fake `docker` asserts no argument contains it).
5. A cache emptied while a container job uses it: the claim and marker protocol holds. Pinned in Task 18.
6. A machine that cannot run the emulator (aarch64, no `/dev/kvm`, a `/dev/kvm` that does not open): setup stops before shipping, naming the reason, unless `--no-android-e2e`; with it, the runners carry the label `no-android-e2e`. Pinned in Task 8 (the laptop side, before shipping), Task 9 (`platform_check`) and Task 2 (`enable-kvm.sh` in each Android job).

---

## PR 1: self-hosted guards (wave 1, Tasks 1 and 2 in parallel)

### Task 1: `free-disk.sh` skips on a self-hosted runner

**Files:**
- Modify: `scripts/ci/free-disk.sh`
- Test: `test/free-disk.bats`
- Docs: `docs/runners.md` ("Self-hosted runners" bullet about `free-disk`), `.github/actions/free-disk/action.yml` description

- [ ] **Step 1: Write the failing test** `@test "skips with a notice and never calls sudo on a self-hosted runner"`: `GITHUB_ACTIONS=true RUNNER_OS=Linux RUNNER_ENVIRONMENT=self-hosted`, `sudo` stubbed; assert status 0, output contains `self-hosted`, `stub_calls sudo` empty. And `@test "WORKFLOWS_FORCE_RUNNER_SCRIPTS=1 still runs it on a self-hosted runner"`.
- [ ] **Step 2: Run** `mise exec -- bats test/free-disk.bats`. Expected: the first new test FAILS (sudo called).
- [ ] **Step 3: Implement**: after the existing guard, unless forced, `RUNNER_ENVIRONMENT=self-hosted` logs `free-disk: a self-hosted runner keeps its own disk; skipping` and exits 0. Header comment says why.
- [ ] **Step 4: Run** the file. Expected: all pass.
- [ ] **Step 5: Commit** `fix(ci): leave a self-hosted runner's disk alone in free-disk`.

### Task 2: `enable-kvm.sh` checks and does not change a self-hosted machine

**Files:**
- Modify: `scripts/ci/enable-kvm.sh`
- Test: `test/enable-kvm.bats`

- [ ] **Step 1: Write the failing tests**, all with `GITHUB_ACTIONS=true RUNNER_OS=Linux RUNNER_ENVIRONMENT=self-hosted` and `WORKFLOWS_KVM_DEVICE` pointing at a file in `$BATS_TEST_TMPDIR` (the device path is overridable for tests, default `/dev/kvm`):
  - `"on a self-hosted runner with a usable /dev/kvm it changes nothing and exports ANDROID_SDK_DIR"`: `sudo` and `udevadm` stubbed and never called; `$GITHUB_ENV` holds `ANDROID_SDK_DIR=<ANDROID_HOME>`.
  - `"on a self-hosted runner without /dev/kvm it fails naming the fix"`: device missing; status 1; output names `kvm` group and `setup-linux-runner`.
  - `"on a self-hosted runner with /dev/kvm not writable it fails naming the fix"`: `chmod 400`; status 1.
  - `"on a hosted runner it still writes the udev rule"` (existing behaviour, now explicit).
- [ ] **Step 2: Run** `mise exec -- bats test/enable-kvm.bats`. Expected: the self-hosted tests FAIL.
- [ ] **Step 3: Implement**: a self-hosted branch before `require_cmd sudo udevadm` checks `[ -r "$dev" ] && [ -w "$dev" ]`, dies with the fix otherwise, then exports `ANDROID_SDK_DIR` as today.
- [ ] **Step 4: Run** the file. Expected: all pass.
- [ ] **Step 5: Commit** `fix(ci): check KVM on a self-hosted runner instead of rewriting udev rules`.

PR 1 ends with `make check` and the docs bullet updated; it is its own pull request.

---

## PR 2: the shared core, macOS only (Task 3, then Task 4, then wave 2: Tasks 5 to 8 in parallel)

### Task 3: `scripts/runner/lib.sh`, the helpers host.sh and tart.sh both had

**Files:**
- Create: `scripts/runner/lib.sh`, `test/runner-lib.bats`
- Modify: `scripts/runner/adapters/host.sh`, `scripts/runner/adapters/tart.sh`, `scripts/runner/job-cleanup.sh` (lock), `scripts/self/package-copies.sh`, `test/package-copies.bats`

**Interfaces:**
- Produces: `runner_write_if_changed FILE MODE` (stdin is the content; prints nothing; returns 0 changed, 1 unchanged), `runner_env_set FILE KEY VALUE`, `runner_env_unset FILE KEY`, `runner_env_get FILE KEY`, `runner_take_lock DIR MAX_WAIT_SECONDS` / `runner_release_lock DIR` (the mkdir lock with stale take-over job-cleanup.sh has), `runner_size_slots COUNT CORES MEMORY_GB` (prints `cpus memory_gb` per slot by tart's rule: cores minus 2 and memory minus 8 GB, divided, at least 1; non-zero with a message when the total exceeds the machine).

- [ ] **Step 1:** Write `test/runner-lib.bats` with a case per function and per exit path (changed and unchanged writes, a key added, replaced, removed, read when absent; a free lock, a held lock timing out, a stale lock taken over; sizing for 1 and 2 slots on 12 cores and 32 GB giving `10 24` and `5 12`, and an overcommit failing).
- [ ] **Step 2:** Run `mise exec -- bats test/runner-lib.bats`. Expected: FAIL (file missing).
- [ ] **Step 3:** Create `lib.sh` by moving the bodies from `host.sh` (`host_write_if_changed`, `host_set_env_line`, `host_unset_env_line`, `host_env_value`), `tart.sh` (`tart_write`, `tart_size_vms`'s arithmetic) and `job-cleanup.sh` (`take_lock`, `take_over`); the old names become the new calls. No behaviour change.
- [ ] **Step 4:** Run `test/runner-lib.bats`, `test/runner-adapters-host.bats`, `test/runner-adapters-tart.bats`, `test/runner-job-cleanup.bats`, `test/package-copies.bats`. Expected: all pass, the existing ones unchanged.
- [ ] **Step 5:** Commit `refactor(app-tooling): share the runner helpers host and tart both carried`.

### Task 4: the platform layer and its dispatch (macOS)

**Files:**
- Create: `scripts/runner/platform/macos.sh`, `test/runner-platform-macos.bats`
- Modify: `scripts/runner/host-setup.sh`, `scripts/runner/adapters/host.sh`, `scripts/runner/adapters/tart.sh` (declarations only), `test/runner-host-setup.bats`, `test/runner_helper.bash`, package copies

**Interfaces (every later task uses these names):**
- Variables: `PLATFORM` (`macos`|`linux`), `PLATFORM_STATE_DIR`, `PLATFORM_DEFAULT_LABEL`, `PLATFORM_SHIP_DIR`, `PLATFORM_MIN_FIRST_FREE_GB`.
- Functions:
  - `platform_check`
  - `platform_keep_awake`
  - `platform_updates`
  - `platform_cores`, `platform_memory_gb`, `platform_boot_time`: each echoes an integer.
  - `platform_runner_archive`: echoes the archive name for the pinned runner version.
  - `platform_runner_sha256`: echoes its pin.
  - `platform_login_path`
  - `platform_service_install DIR`, `platform_service_restart DIR`, `platform_service_remove DIR`.
  - `platform_service_state DIR`: echoes `running`, `stopped` or `absent`.
  - `platform_toolchain TOOLCHAIN_DIR`: what host mode installs beyond `toolchain.sh`; macOS runs `ios.sh`.
  - `platform_device_env I`: prints the `KEY=VALUE` lines for runner `i`'s `.env`; macOS prints `WORKFLOWS_SIM_NAME=<name>-<i>`.
  - `platform_device_ensure I`, `platform_device_erase I`, `platform_device_remove I`.
  - `platform_caches`: prints `name|path|cap variable` lines.
  - `platform_github_app_key APP_ID`: prints the PEM on stdout.
- Adapter declaration: each adapter sets `ADAPTER_PLATFORMS` (`host`: `macos linux`; `tart`: `macos`; `container`: `linux`).

- [ ] **Step 1:** Write `test/runner-platform-macos.bats` (one case per function, against the existing macOS fakes in `runner_helper.bash`), and in `test/runner-host-setup.bats` add `"tart on a Linux machine is refused before any change, naming host and container"` (fake `uname -s` = Linux, a stub `platform/linux.sh` that defines the variables only) and `"an unknown platform is refused"` (`uname -s` = FreeBSD).
- [ ] **Step 2:** Run both files. Expected: the new cases FAIL.
- [ ] **Step 3:** Move every macOS-specific line the code map classes PARAMETERISE or MACOS-ONLY out of `host-setup.sh` and `adapters/host.sh` into `platform/macos.sh` as the functions above; `host-setup.sh` maps `uname -s` (`Darwin` → `macos`, `Linux` → `linux`, else die), sources `platform/$PLATFORM.sh`, sources the adapter, and refuses a mode whose `ADAPTER_PLATFORMS` lacks `$PLATFORM`. The token variables become `LC_RUNNER_*`. `sha_ok` in `scripts/setup/lib.sh` falls back to `sha256sum` when `shasum` is missing (and its test, `test/setup-lib.bats` or the file that holds `sha_ok`'s cases, gains that case).
- [ ] **Step 4:** Run every `test/runner-*.bats` and `test/package-copies.bats`. Expected: all pass; macOS expectations unchanged.
- [ ] **Step 5:** Commit `refactor(app-tooling): move the runners' macOS specifics behind a platform layer`.

### Task 5 (wave 2): `adapters/host.sh` through the platform functions

**Files:** Modify `scripts/runner/adapters/host.sh`, `test/runner-adapters-host.bats` (paths only).
**Interfaces:** Consumes Task 4's functions. Produces nothing new.

- [ ] Steps: replace every `launchctl`, `svc.sh`, `simctl`, `zsh -lc`, `sysctl` and archive name in `host.sh` with the platform call; `.env` gets `platform_device_env I`'s lines instead of the hard-coded `WORKFLOWS_SIM_NAME`. Run `test/runner-adapters-host.bats` before (green) and after (green, unchanged). `rtk proxy grep -nE 'launchctl|simctl|sysctl|svc\.sh|zsh' scripts/runner/adapters/host.sh` prints nothing. Commit `refactor(app-tooling): run the host adapter through the platform layer`.

### Task 6 (wave 2): `job-cleanup.sh` through the platform functions

**Files:** Modify `scripts/runner/job-cleanup.sh`, `scripts/runner/adapters/host.sh`'s hook copy step (it also copies `platform/<platform>.sh` and `lib.sh` into `hooks/`), `test/runner-job-cleanup.bats`.

- [ ] Steps: the boot time, simulator erase, cache table and state directory come from the platform; `TMPDIR` defaults to `/tmp` when unset (a new case: `"an unset TMPDIR prunes /tmp's old entries"`, with the directory overridable for the test). Existing cases unchanged. Commit `refactor(app-tooling): run the job hooks through the platform layer`.

### Task 7 (wave 2): `github-app.sh` shared, the key from the platform

**Files:** Move `scripts/runner/tart/github-app.sh` → `scripts/runner/github-app.sh`; move `test/runner-tart-github-app.bats` → `test/runner-github-app.bats`; modify `scripts/runner/tart/slot.sh` (the path only), `tart/lib.sh` (the required keys: `github-app.sh` needs only the App identifier, installation identifier, URL, labels and group).

- [ ] Steps: the keychain read becomes `platform_github_app_key "$RUNNER_APP_ID"`; a new case `"the key comes from the platform layer"` stubs the function. Existing cases pass. Commit `refactor(app-tooling): share the GitHub App registration between runner modes`.

### Task 8 (wave 2): `remote-setup.sh` knows the platform

**Files:** Modify `scripts/runner/remote-setup.sh`, `test/runner-remote-setup.bats`.

- [ ] **Step 1:** Failing cases:
  - `"REMOTE_SETUP_PLATFORM=linux at a Darwin machine is refused before shipping, naming setup-macos-runner"`, and the converse;
  - `"Linux: an aarch64 machine is refused before shipping"`, `"Linux: a machine without /dev/kvm is refused before shipping, naming nested virtualisation"`, `"Linux: a /dev/kvm that does not open is refused"`, `"Linux: --no-android-e2e ships anyway and passes RUNNER_NO_ANDROID_E2E=1"` (the remote `facts` action reports `arch=` and `kvm=ok|missing|closed`);
  - `"the tokens travel as LC_RUNNER_*"`;
  - `"the ship directory and default label follow the platform"`.
- [ ] **Step 2:** Run the file. Expected: the new cases fail.
- [ ] **Step 3:** Implement:
  - the remote `facts` action prints `platform=` from `uname -s` before shipping, and a mismatch dies;
  - `REMOTE_SETUP_PLATFORM` defaults to `macos`;
  - `REMOTE_RUNNER_HOME` defaults to the platform's ship directory;
  - the remote half's service queries go through `runner/platform/<p>.sh` sourced from `current`, after shipping.
- [ ] **Step 4:** Run the file. Expected: all pass, the old cases unchanged.
- [ ] **Step 5:** Commit `refactor(app-tooling): make the remote runner setup platform-aware`.

PR 2 ends with `make check`; the docs change only where a name moved (`AGENTS.md` layout lines, `docs/runners.md` paths). It is its own pull request.

---

## PR 3: Linux host mode (Task 9, then wave 3: Tasks 10 to 14 in parallel, then Task 15)

### Task 9: `platform/linux.sh` and the Linux fakes

**Files:** Create `scripts/runner/platform/linux.sh`, `test/runner_helper_linux.bash`, `test/runner-platform-linux.bats`; package copies.

**Interfaces:** Task 4's functions, for Linux:
- `platform_check`:
  - unless `RUNNER_NO_ANDROID_E2E=1`: `uname -m` is `x86_64`, `/dev/kvm` exists and opens for reading and writing, the `kvm` module is loaded; each failure dies naming the reason and the fix (cases: aarch64, missing device, unopenable device, all three passing);
  - with `RUNNER_NO_ANDROID_E2E=1`: `x86_64` or `aarch64`, and `no-android-e2e` is appended to `RUNNER_LABELS`;
  - `/etc/os-release` says Ubuntu 24.04 or 26.04, with the path overridable;
  - `systemctl` exists and `sudo -n true` works, or `sudo` can prompt on a terminal;
  - the runner's user is added to `/dev/kvm`'s group (the device path overridable for the tests).
- `platform_keep_awake`: `sudo systemctl mask sleep.target suspend.target hibernate.target hybrid-sleep.target`, only when one is not masked.
- `platform_updates`: writes `Unattended-Upgrade::Automatic-Reboot "false";` to `/etc/apt/apt.conf.d/52linux-runner` when absent (the path is overridable).
- `platform_cores`, `platform_memory_gb` and `platform_boot_time`: read `nproc`, `$PLATFORM_PROC_DIR/meminfo` and `$PLATFORM_PROC_DIR/stat` (default `/proc`).
- The service functions: `sudo ./svc.sh install "$USER"`, and `systemctl is-active` on the unit name `svc.sh` writes to `.service`.
- `platform_login_path`: `bash -lc`.
- `platform_device_env I`: the four lines from Global Constraints, plus `ANDROID_HOME`.
- The device functions: create, empty or delete `<RUNNER_HOME>/<i>/avd`.
- `platform_caches`: `pnpm|<pnpm store>|RUNNER_PNPM_STORE_CAP_GB`, `gradle|~/.gradle/caches|RUNNER_GRADLE_CAP_GB` (default 20) and `android-downloads|~/.android/cache|RUNNER_ANDROID_CACHE_CAP_GB` (default 10).
- `platform_github_app_key APP_ID`: `systemd-creds decrypt` of `$RUNNER_HOME/github-app.cred`, or `$CREDENTIALS_DIRECTORY/github-app` inside the slot service.

- [ ] Steps: a test case per function and per exit path against `runner_helper_linux.bash`'s fakes (`uname`, `systemctl`, `sudo`, `nproc`, `getent`, `stat`, `id`, `sha256sum`, `systemd-creds`, an os-release file, a proc directory). Run, fail, implement, pass. Commit `feat(app-tooling): the Linux platform layer for self-hosted runners`.

### Task 10 (wave 3): the Linux toolchain for host mode

**Files:** Modify `scripts/runner/platform/linux.sh` (`platform_toolchain`), `scripts/setup/android.sh` (a `--sdk-only` mode that installs the command-line tools, platform tools and `JAVA` without reading an app's catalog), `test/android.bats` or the file holding `android.sh`'s cases, `test/runner-platform-linux.bats`.

- [ ] Step 0, recon: list every command the Linux jobs run (`.github/workflows/*.yml`, `.github/actions/*`, and the scripts they call) that no step installs. Write the list into the task's commit message and into `docs/runners.md` (Task 15). The Ubuntu package for each goes into `platform_toolchain` as one `apt-get install --no-install-recommends` call, asked about unless `--yes`.
- [ ] Steps: failing cases `"--sdk-only installs the command-line tools and platform tools without an app"` and `"platform_toolchain installs the missing parity packages and the SDK once"` (a second run changes nothing). Implement, pass. Commit `feat(app-tooling): install the Linux runner toolchain and Android SDK once`.

### Task 11 (wave 3): host mode on Linux end to end against fakes

**Files:** Modify `test/runner-adapters-host.bats` (a Linux block using `runner_helper_linux.bash`), `scripts/runner/adapters/host.sh` only if the block finds a macOS assumption left.

- [ ] Steps: failing cases:
  - `"Linux: three runners get their own service, avd home, adb server and emulator ports"`: runner 1's `.env` has `ANDROID_ADB_SERVER_PORT=5037`, `WORKFLOWS_EMULATOR_PORT=5554` and `WORKFLOWS_PORT_OFFSET=0`; runner 3's has `5057`, `5574` and `200`;
  - `"Linux: lowering --runners removes the surplus runner's service, avd home and registration"`;
  - `"Linux: --status lists each runner's systemd state"`.

  Then implement and make them pass. Commit `test(app-tooling): hold the host adapter to Linux`.

### Task 12 (wave 3): the emulator port and the cache skips in `test-e2e.yml`

**Files:**
- Create: `scripts/e2e/emulator-port.sh`, `test/emulator-port.bats`
- Modify: `.github/workflows/test-e2e.yml` (both `android-emulator-runner` steps, the system image and virtual device cache steps), `test/workflow-shape.bats`

- [ ] Steps:
  - The script prints `port=<WORKFLOWS_EMULATOR_PORT or 5554>` to `$GITHUB_OUTPUT` through `gh_output`, and checks it with `require_uint`. Its cases: unset gives 5554; 5574 gives 5574; a non-number fails; an odd port fails, because an emulator console port is even.
  - The workflow adds a step `Emulator port` (`id: emulator`) before `Bake AVD snapshot`. Both emulator steps get `emulator-port: ${{ steps.emulator.outputs.port }}`. The four system-image and virtual-device cache steps get `&& runner.environment != 'self-hosted'`.
  - `test/workflow-shape.bats` asserts all of this.
  - Run `make test-smoke-local-android` before the PR.
  - Commit `feat(e2e): give each self-hosted runner its own emulator port and keep its devices warm`.

### Task 13 (wave 3): `setup-linux-runner`

**Files:**
- Create: `packages/app-tooling/bin/setup-linux-runner.mjs`, `packages/app-tooling/setup-linux-runner.test.mjs`
- Modify: `packages/app-tooling/package.json` (`bin`), `packages/app-tooling/README.md`, the `help` program's listing if it enumerates bins

- [ ] Steps: mirror `setup-macos-runner.mjs` with `REMOTE_SETUP_COMMAND=setup-linux-runner` and `REMOTE_SETUP_PLATFORM=linux`. The tests mirror its 7 cases, plus one asserting `REMOTE_SETUP_PLATFORM`; the shipped-files case includes `runner/platform/linux.sh` and `runner/lib.sh`. `make test-package` stays at 100%. Commit `feat(app-tooling): setup-linux-runner`.

### Task 14 (wave 3): the Linux runner pins

**Files:** Modify `packages/app-tooling/versions.json`, the rendered `scripts/lib/versions.sh` and its package copy, `scripts/self/check-version-pins.sh` or the dependency-age data if they enumerate runner pins, their tests.

- [ ] Steps: `ACTIONS_RUNNER_SHA256_LINUX_X64` and `ACTIONS_RUNNER_SHA256_LINUX_ARM64` for the pinned `ACTIONS_RUNNER_VERSION`, resolved from the release's published checksums. `platform/linux.sh`'s `platform_runner_sha256` picks by `uname -m`. Run `make check-version-pins`; expected: passes. Commit `chore(dependencies): pin the Linux runner archives`.

### Task 15: docs for Linux host mode

**Files:** `docs/runners.md`, `packages/app-tooling/README.md`, `AGENTS.md` (layout lines), `README.md`, `docs/README.md`.

- [ ] Steps:
  - `docs/runners.md` gets "Self-hosted Linux runner", and moves the shared parts (modes, job hooks, caches, what never runs there) into a section both platforms point at.
  - It lists the parity tools and says to keep release builds on hosted runners.
  - It covers the `kvm` group, the unattended-upgrades setting, and `--runners` sizing for the emulator (one runner per 4 cores and 8 GB).
  - Run `test/docs-facts.bats` and `test/docs-contract.bats`.
  - `git grep` every renamed name.
  - Commit `docs(app-tooling): set up self-hosted Linux runners`.

PR 3 ends with `make check`, plus a real run on an Ubuntu machine with KVM (setup with `--runners 2`, an Android E2E job from the template, `--status`, `--remove`) before it is released.

---

## PR 4: Linux container mode (wave 4: Tasks 16 and 18 in parallel, then 17, then 19 and 20, then 21)

### Task 16: the job image

**Files:**
- Create: `scripts/runner/container/Dockerfile`, `scripts/runner/container/entrypoint.sh`, `scripts/runner/container/image-build.sh`, `test/runner-container-entrypoint.bats`, `test/runner-container-image-build.bats`
- Modify: `versions.json` (`RUNNER_CONTAINER_BASE_IMAGE` with its digest)

**Interfaces:**
- Produces: `image-build.sh --work DIR`, which prints `RUNNER_IMAGE=linux-runner-<7-character sha256 of the Dockerfile, entrypoint.sh, lib/common.sh, lib/versions.sh and setup/*.sh>`. It builds nothing when that image exists.
- The image's user is `runner`, with a uid matching the slot user and a group matching the host's kvm group id (build arguments `RUNNER_UID`, `KVM_GID`).
- `entrypoint.sh` reads one line from stdin and runs `./run.sh --jitconfig "$line"` from inside the container. That is inside, not the host's process list. It dies on an empty line.

- [ ] Steps:
  - Failing cases for `entrypoint.sh`: it reads stdin once, an empty stdin fails, and the runner gets the configuration.
  - Failing cases for `image-build.sh`: it hashes its inputs, an existing image means no build, a changed input means a new name, and a failed `docker build` fails.
  - Implement both, make the cases pass, and commit `feat(app-tooling): the Linux runner job image`.

### Task 17: the container slot

**Files:** Create `scripts/runner/container/slot.sh`, `test/runner-container-slot.bats`.

**Interfaces:**
- Consumes: Task 7's `github-app.sh jit NAME` and Task 16's image name.
- Produces: the state files `state/slot<i>`, `.waiting`, `.last`, `.last-register` and `.ready`, in tart's formats, which `remote-setup.sh`'s verification reads.

- [ ] Steps: failing cases for each phase. Recover removes `slot<i>-*`. Gate waits with `low disk`. Register's failure writes `.last-register failed`. Run passes the hardening flags. Each loop records the result. One case: `"the just-in-time configuration is in no docker argument"`, where the fake `docker` logs its arguments and the test greps for the token. Implement following the phases of `tart/slot.sh`, reusing `lib.sh`. Commit `feat(app-tooling): run each Linux job in a fresh container`.

### Task 18: container disk-clean

**Files:** Create `scripts/runner/container/disk-clean.sh`, `test/runner-container-disk-clean.bats`.

- [ ] Steps: cleaners in order:
  - orphan containers;
  - images, keeping the current one and the newest other;
  - `docker builder prune` over a cap;
  - the shared cache over its cap, emptied only while no slot is busy, behind the `cache-cleaning` marker.

  A failing case each, plus `"a busy slot keeps the cache"`. Implement and pass. Commit `feat(app-tooling): keep a Linux container runner's disk in bounds`.

### Task 19: `adapters/container.sh`

**Files:** Create `scripts/runner/adapters/container.sh`, `test/runner-adapters-container.bats`.

- [ ] Steps: `adapter_check`:
  - Docker installed (else offered: `apt-get install docker.io`);
  - the user in the `docker` and `kvm` groups;
  - the App identifiers set;
  - the credential `github-app.cred` present, or a hint to the one command that makes it (`systemd-creds encrypt --name=github-app - github-app.cred` with the key on stdin);
  - sizing with `runner_size_slots`.

  `adapter_setup` writes `runner.env`, copies the scripts under `RUNNER_HOME/scripts`, builds the image, and writes the systemd units `linux-runner-container-slot@.service` (with `LoadCredentialEncrypted=github-app:<path>`, `Restart=always` and `TimeoutStopSec=120`) and `linux-runner-container-disk-clean.timer` (hourly). It enables `--runners` slots and stops the surplus ones, asking before it reloads them. `adapter_status` and `adapter_remove` mirror tart's. Failing cases for each path, then implement and pass. Commit `feat(app-tooling): the container mode for Linux runners`.

### Task 20: `remote-setup.sh` for container mode

**Files:** Modify `scripts/runner/remote-setup.sh`, `test/runner-remote-setup.bats`, `packages/app-tooling/setup-linux-runner.test.mjs` (the `--help` flags).

- [ ] Steps:
  - `--mode container`, `--cpus N` and `--memory-gb N` are Linux only, and refused on macOS.
  - The `slots` action reads `systemctl is-active linux-runner-container-slot@<i>` on Linux.
  - Verification is the same as tart's.
  - It mints no tokens: as with tart, the App registers.
  - Failing cases first, then implement and pass.
  - Commit `feat(app-tooling): set up Linux container runners from the laptop`.

### Task 21: docs for container mode

**Files:** Create `docs/runners-container.md`, which mirrors `docs/runners-tart.md`. Modify `docs/runners.md`, `docs/README.md`, the package README and `AGENTS.md`.

- [ ] Steps:
  - Cover what you need, the App and the credential, sizing, the hardening and why the `docker` group is root, what never runs there, and a diagram of the slots.
  - Run the docs tests and commit `docs(app-tooling): the container mode for Linux runners`.

PR 4 ends with `make check`, plus a real run (container mode, two slots, one Android E2E job, `--status`, `--remove`) before it is released.
