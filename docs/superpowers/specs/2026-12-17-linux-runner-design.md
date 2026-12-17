# Self-hosted Linux runners: design

Written from `origin/main` at `a038ef4`.

## Intent

The app-tooling package can turn a Mac into self-hosted GitHub Actions
runners with one command from a laptop (`setup-macos-runner HOST URL ...`).
Linux gets the same: `setup-linux-runner HOST URL ...` turns an Ubuntu machine
into self-hosted runners for every Linux job the workflows run, Android E2E
included, and is as simple to set up as the Mac, with feature parity.

"Feature parity" means the Linux setup offers what the Mac one does:

- one command from the laptop over ssh, the same flags, `--status` and
  `--remove`, idempotent, asking before each change unless `--yes`;
- the runner files shipped from the package the app pins, so the runners are
  that package's version, with no access to GitHub needed on the machine for
  them;
- two modes, like `host` and `tart`:
  - `host`: several runners directly on the machine, each with its own
    directory, service, ports and emulator state;
  - `container`: a fresh container per job, deleted after it, registered just
    in time through the same GitHub App the tart mode uses;
- job hooks that start every job on a clean machine, keep three caches warm
  under size caps, and fail a job up front when the disk is short;
- the same post-setup verification (runners online, slots registered).

## Goals

- `setup-linux-runner` in the package, beside `setup-macos-runner`, with the
  same flags; `--mode host|container`.
- One shared core: the code that does not depend on the operating system
  (argument handling, delivery, registration, job hooks' locks and disk gate,
  status and remove, GitHub App registration) exists once and both platforms
  use it. Each platform adds only a thin layer.
- Android E2E runs on a self-hosted Linux runner the way iOS E2E runs on a
  self-hosted Mac: the guide's E2E caller gains
  `linux-runner: ${{ vars.WORKFLOWS_LINUX_RUNNER || 'ubuntu-latest' }}`
  beside its `macos-runner` line, so an app moves its Android E2E by setting
  one repository variable (a contract change, with the fixture, in step 3).
  Other callers stay on hosted runners; an app may point its checks, unit or
  web jobs at the label itself, and the parity tools cover those jobs too.
  (My call, for parity with the Mac.)
- Several host-mode runners on one machine never collide: Metro, the mock API,
  the Android emulator's console and adb ports, the adb server and the
  emulator's virtual devices are each runner's own.

## Non-goals

- No change to the tart mode's internals (`tart/slot.sh`, the image build,
  `vm-provision.sh`, disk-clean): they stay as they are. Sharing the slot loop
  between tart and container is later work, once a real tart run can prove the
  refactor (see "Constraints").
- No Kubernetes, no runner autoscaling, no cloud provisioning. The machine
  exists; this sets it up.
- No signing or store credentials on these runners. As with tart, release
  builds (`build-android.yml` with a keystore, every `publish-*` workflow) stay
  on hosted runners, and the docs say so.
- No support for distributions other than Ubuntu LTS (24.04 and 26.04).
- No Android E2E on an arm64 Linux machine: `test-e2e.yml` runs an x86_64
  system image, which KVM cannot run on arm64. An arm64 machine is accepted
  only with `--no-android-e2e` (below).
- No rename of the `macos-runner` or `linux-runner` workflow inputs. They are
  a different thing from the setup tool and its default label.

## Anti-goals (it fails even if it works)

- The Mac setup changes behaviour. The Mac's existing bats tests pass with no
  edit beyond moved paths; a change of expected output in them is a red flag.
- A job on a self-hosted machine deletes or changes something the machine
  owns: `free-disk.sh` pruning every Docker image or the machine's NDKs, or
  `enable-kvm.sh` making `/dev/kvm` world-writable.
- A job container can reach the host's Docker daemon, run privileged, or read
  the just-in-time registration from `docker inspect` or the process list.
- Linux setup is harder than the Mac's: more manual steps, or a step the Mac
  does for you that Linux leaves to the reader.

## Constraints

- Everything in `AGENTS.md` applies: every script has its own bats file
  covering each exit path against fakes (`stub_cmd`, `as_fakes`); package code
  at 100% lines, branches and functions; shellcheck clean under strict bash;
  `require_env`; `group`/`endgroup` around long phases; docs and diagrams in
  the same PR; no organisation-specific names.
- Pins live in `packages/app-tooling/versions.json` only, rendered by
  `render-versions.mjs`, under the dependency-age rule (patch 1 day, minor or
  major 7 days; development tools at most 90 days old, runtime at most 30).
- `scripts/runner/` is copied byte for byte into `packages/app-tooling/runner/`
  by `scripts/self/package-copies.sh`; every new file gets a line there and in
  `test/package-copies.bats`, and the files the bin ships are in
  `package.json` `files`.
- The Mac paths cannot be run for real right now (the CI Mac is halted), so a
  change to them is proven by the unchanged Mac tests only. That is why the
  tart internals are out of scope and the Mac host mode is refactored only
  where the platform layer needs it.
- A change that reaches `build-android.yml` or what it runs needs
  `make test-smoke-local-android` before the PR (`AGENTS.md`).

## Approaches considered

1. **One shared core and a thin platform layer (chosen).** The operating
   system independent parts of `scripts/runner/` stay or move into shared
   files; `platform/macos.sh` and `platform/linux.sh` hold what differs;
   Linux gets a `host` adapter path and a new `container` adapter. One set of
   fixes reaches both platforms. Costs a refactor of the Mac host path,
   held to its existing tests.
2. **A separate Linux copy of `scripts/runner/`.** Quicker to start, leaves the
   Mac untouched, but every later fix is made twice and the copies drift.
   Dropped.
3. **GitHub's Kubernetes runner controller.** The official ephemeral runner,
   but it needs a cluster, far from "as simple as the Mac". Dropped.

For the fresh-per-job mode, Docker containers were chosen over virtual
machines (libvirt, Firecracker): they start in seconds and the emulator gets
`/dev/kvm` directly, with no nested virtualisation. The cost is a shared
kernel, weaker isolation between jobs than tart's virtual machines; the
hardening below narrows it.

## Design

### Layout

```
scripts/runner/
  remote-setup.sh        shared: laptop side, ssh delivery, tokens, verification
  host-setup.sh          shared: machine side, the driver (was macOS-flavoured)
  job-cleanup.sh         shared: the job hooks; platform cleaners come from the layer
  lib.sh                 new, shared: helpers host.sh and tart.sh both had
                         (write-if-changed, env lines, settings from runner.env,
                         the lock directory with stale take-over, sizing)
  github-app.sh          moved from tart/: just-in-time registration; the key
                         source comes from the platform layer
  platform/macos.sh      new: everything macOS-specific host-setup, host.sh,
                         job-cleanup and remote-setup's remote half call
  platform/linux.sh      new: the same functions for Ubuntu
  adapters/host.sh       shared: N runners on the machine, via platform functions
  adapters/tart.sh       macOS only, unchanged apart from moved helpers
  adapters/container.sh  new, Linux only
  tart/...               unchanged
  container/
    Dockerfile           the job image
    entrypoint.sh        reads the registration from stdin, runs one job
    slot.sh              one slot's loop (systemd service)
    disk-clean.sh        hourly (systemd timer) and from a slot's gate
    image-build.sh       builds the image, named after a hash of its inputs
```

`host-setup.sh` decides the platform from `uname -s` and sources
`platform/<platform>.sh` before the adapter. An adapter declares the platforms
it supports (`ADAPTER_PLATFORMS="macos"`); asking for tart on Linux or
container on macOS is refused before anything changes, naming the modes the
platform has.

### The platform interface

Each `platform/<name>.sh` defines the same functions, each a few lines. The
builder settles the exact list from the code map; it covers at least:

| Function | macOS | Linux |
|---|---|---|
| `platform_check` | Apple Silicon, automatic login, GUI session, Xcode | Ubuntu LTS, `systemd`, `sudo` usable, and the Android E2E assertion below |
| `platform_keep_awake` | `pmset` | mask `sleep`, `suspend`, `hibernate` and `hybrid-sleep` targets |
| `platform_updates` | automatic macOS updates off | unattended security upgrades kept, automatic reboot off (a reboot mid-job kills it; turning security updates off on a server is worse) |
| `platform_cores`, `platform_memory_gb`, `platform_boot_time` | `sysctl` | `nproc`, `/proc/meminfo`, `/proc/stat` `btime` (read through an overridable directory so tests can fake it) |
| `platform_runner_archive` | `actions-runner-osx-arm64` | `actions-runner-linux-x64` or `-linux-arm64` |
| `platform_service_install/restart/state/remove` | `svc.sh`, `launchctl` in the GUI domain | `sudo ./svc.sh install <user>`, `systemctl` |
| `platform_login_path` | `zsh -lc` | `bash -lc` |
| `platform_device_ensure I`, `platform_device_erase I`, `platform_device_remove I` | the runner's simulator (`simctl`) | the runner's Android virtual device home (`ANDROID_AVD_HOME`) |
| `platform_caches` | pnpm store, CocoaPods, DerivedData | pnpm store, Gradle (`~/.gradle/caches`), Android SDK downloads |
| `platform_github_app_key` | the login keychain item, as today | a `systemd-creds` encrypted credential, decrypted only into the slot service's credentials directory |
| `platform_state_dir`, default label, ship directory | `~/.macos-runner`, `macos-runner`, `~/macos-runner` | `~/.linux-runner`, `linux-runner`, `~/linux-runner` |

The macOS functions are the existing lines moved, not rewritten. The
environment variables that carry the tokens over ssh become
`LC_RUNNER_REGISTRATION_TOKEN` and `LC_RUNNER_REMOVAL_TOKEN`: both ends ship
in the same tarball, so the rename needs no transition. `sha_ok` gains a
`sha256sum` fallback, since a minimal Ubuntu may not have `shasum`.

### The machine must be able to run the emulator

Android E2E needs an x86_64 machine whose `/dev/kvm` works: the workflows
run an x86_64 system image, and without KVM the emulator is too slow to use.
Most rented cloud machines have no `/dev/kvm` (their provider would have to
turn nested virtualisation on), and an arm64 machine cannot run that image at
all. Setup asserts it, twice:

- **Before anything is shipped,** `remote-setup.sh` reads the machine's
  `uname -m` and whether `/dev/kvm` exists and opens (a read and write open,
  `test -r && test -w` as root, and the `kvm` module loaded), and stops with
  the reason and the fix: "an x86_64 machine is needed for Android E2E; this
  one is aarch64", "no /dev/kvm: hardware virtualisation is off in the
  firmware, or this is a cloud machine without nested virtualisation",
  "/dev/kvm exists but cannot be opened".
- **On the machine,** `platform_check` asserts the same, so a run of
  `host-setup.sh` there is held to it too.
- **In each Android E2E job,** `enable-kvm.sh` checks that the runner's user
  can open `/dev/kvm` and fails that job naming the fix (step 1). The job
  hooks do not check it, so a broken KVM never fails a unit or checks job.

`--no-android-e2e` is the one way past it, for a machine meant for checks,
unit tests and builds: setup then goes ahead, adds the label `no-android-e2e`
beside the runner's own, and says plainly that Android E2E must not be
pointed at these runners. Without the flag a failed assertion changes
nothing.

### The command

`packages/app-tooling/bin/setup-linux-runner.mjs` mirrors
`setup-macos-runner.mjs`: it runs `runner/remote-setup.sh` with
`REMOTE_SETUP_COMMAND=setup-linux-runner` and `REMOTE_SETUP_PLATFORM=linux`.
`remote-setup.sh` reads the remote machine's `uname -s` first and refuses a
platform mismatch ("HOST is a Mac; use setup-macos-runner"). Flags are the
Mac's: `--mode`, `--runners`, `--labels`, `--name`, `--group`, `--yes`, plus
`--no-android-e2e` (above), and
for container mode `--cpus` and `--memory-gb` per slot (the tart flags
`--vm-cpus` and `--vm-memory-gb` stay as they are on the Mac).

`setup-macos-runner` keeps its name and behaviour.

### Linux host mode

As the Mac's host mode: runner `i` is `<name>-<i>` in `<RUNNER_HOME>/<i>`,
one systemd service each, all under one user so the caches are shared under
the existing busy marks and cache lock. That user is a dedicated service
user (`--user`, default `github-runner`) with no `sudo` rights, created by
setup: the person running setup needs `sudo`, the jobs never get it, so a job
cannot change what the machine owns. (My call: on the Mac a job's `sudo`
needs a password, so it has none either.) The runner directories, toolchain
and caches belong to that user; setup works on them through
`sudo -u <user>`. Each runner's `.env` gets, beside
`RUNNER_INDEX` and `WORKFLOWS_PORT_OFFSET`:

| Variable | Runner `i` | For |
|---|---|---|
| `ANDROID_AVD_HOME` | `<RUNNER_HOME>/<i>/avd` | its own emulator devices and snapshots |
| `ANDROID_ADB_SERVER_PORT` | `5037 + 10 * (i - 1)` | its own adb server |
| `WORKFLOWS_EMULATOR_PORT` | `5554 + 10 * (i - 1)` | its emulator's console port (adb takes the next one) |
| `ANDROID_HOME` | the machine's SDK | what `android-sdk-install.sh` and `enable-kvm.sh` need |

`test-e2e.yml` passes `emulator-port` to both `android-emulator-runner`
steps. The runner's `.env` is the process environment, not the `env`
expression context, so a small step script writes the port to
`$GITHUB_OUTPUT` (5554 when unset), the way `step-timeout.sh` does for the
suite timeout. On a self-hosted runner the system-image and virtual device
cache steps are skipped, as the pnpm and CocoaPods ones already are
(`runner.environment != 'self-hosted'`): the device is kept warm on the
machine instead. The builder verifies that the emulator action and
`avdmanager` honour `ANDROID_AVD_HOME`; if not, the runner's own
`ANDROID_USER_HOME` does the same job.

The toolchain is installed once, as on the Mac: `toolchain.sh` (already
Linux-aware), the Android command-line tools at the pin `android.sh` uses,
into one SDK directory under `RUNNER_HOME/toolchain`, and Java at the pin the
workflows use. `android.sh` today assumes an app's root (it reads the React
Native catalog); the builder either gives it a mode that installs only the
command-line tools and the platform pins, or installs them in the adapter, and
says which.

**Hosted-image parity.** GitHub's Ubuntu image carries tools the workflows
may call without installing (`jq`, `unzip`, `zip`, `git`, `curl`, build
essentials, Java, Docker). The builder lists every command the Linux jobs run
that no workflow step installs, and `platform_check` or the toolchain step
provides each, from Ubuntu's packages. The list goes in `docs/runners.md`.

### Linux container mode

The machine keeps a pool of slots, one systemd service each
(`linux-runner-container-slot@<i>`), plus an hourly disk-clean timer. A
slot's loop has the tart slot's phases and writes the same state files
(`slot<i>`, `.waiting`, `.last`, `.last-register`, `.ready`), so
`remote-setup.sh`'s verification reads both modes the same way:

1. **Recover:** remove leftover containers named `slot<i>-*`.
2. **Gate:** free disk at least `RUNNER_MIN_FREE_GB`, else run disk-clean,
   else wait with `low disk`.
3. **Register:** mint a just-in-time configuration through `github-app.sh`.
4. **Run:** `docker run --rm -i --name slot<i>-<id>` with:
   - `--device /dev/kvm --group-add <kvm group>`;
   - `--cpus`, `--memory` from the slot's size;
   - the cache volume at `/opt/runner-cache` (pnpm store, Gradle);
   - `--security-opt no-new-privileges`, `--cap-drop ALL`, no
     `--privileged`, no Docker socket, a non-root user;
   - the just-in-time configuration on stdin, read once by `entrypoint.sh`,
     never an argument or an environment variable.
5. **Cleanup:** the container is gone with `--rm`; record the result.

**What stays warm.** A fresh container would download the Android system
image (about 866 MB) and the NDKs Gradle asks for on every job. The Android
SDK therefore lives in the shared cache volume beside Gradle and the pnpm
store, under the same cap and marker protocol: setup installs the pinned
system image into it once, Gradle adds NDKs as apps ask. The emulator's
virtual device and its snapshot are made in the container for each job and go
with it. On a self-hosted runner the system-image and virtual-device cache
steps of `test-e2e.yml` are skipped in both modes; the snapshot step then runs
every job, which costs a cold boot (about a minute) in container mode and is
free in host mode, where the device stays. (My call.)

Slot count has no licence cap: setup sizes slots as tart does (cores minus 2
and memory minus 8 GB, divided between them) and warns below 4 CPUs or 8 GB a
slot. The cache emptying uses the existing claim and marker protocol, so a
cache is never emptied under a running job.

The image comes from `container/Dockerfile` on the official Ubuntu LTS image,
pinned by digest, with the pinned runner, mise and toolchain, the Android
command-line tools and the hosted-image parity tools. It is built on the
machine at setup and named `linux-runner-<hash of its inputs>`, as the tart
image is; a setup with unchanged inputs builds nothing. Docker Engine is
Ubuntu's own `docker.io` package, installed by setup if missing, so security
updates arrive with the system's. The slot service's user is in the `docker`
group, which is root on that machine; the machine is dedicated to the
runners, as the Mac is, and the docs say so.

### Fixes to the existing job scripts

Any step that calls `sudo` fails on these runners, by design. Three do today:

On a self-hosted runner (`RUNNER_ENVIRONMENT=self-hosted`, which the runner
sets on every job):

- `free-disk.sh` skips with a log line, as it does off Linux.
- `enable-kvm.sh` changes nothing: it checks that `/dev/kvm` is readable and
  writable by the job and fails naming the fix (the runner's user in the
  `kvm` group, which setup does) when it is not. It still exports
  `ANDROID_SDK_DIR`.
- `scripts/web/playwright-install.sh` drops `--with-deps` (which runs
  `sudo apt-get`) and installs only the browsers; the browsers' system
  libraries are installed by setup and baked into the job image.

These ship first, on their own: they protect any self-hosted Linux runner
today, set up by these scripts or not.

### Delivery in order

Each step is a PR that stands alone, green, with docs:

1. The self-hosted guards in `free-disk.sh` and `enable-kvm.sh`.
2. The shared core and the platform layer, macOS only: the Mac's behaviour
   unchanged, its tests passing with moved paths only.
3. Linux host mode, `setup-linux-runner`, the emulator port and the cache
   skips in `test-e2e.yml` (with `make test-smoke-local-android`).
4. Linux container mode.

### Tests

- Every new script has its own bats file; Linux fakes for `uname`,
  `systemctl`, `nproc`, the `/proc` reads, `sudo`, `docker`, `systemd-creds`,
  `getent`, `stat` and `sha256sum`, in a helper beside
  `test/runner_helper.bash`.
- The shared files are tested under both the macOS and the Linux fakes, so a
  macOS command left in shared code fails a test.
- `setup-linux-runner.test.mjs` mirrors `setup-macos-runner.test.mjs`,
  including the shipped-files check.
- A real run before step 3 and step 4 are released: setup, a job, `--status`
  and `--remove` on a real Ubuntu machine with KVM (see "Open").

### Docs

`docs/runners.md` gains "Self-hosted Linux runner" beside the macOS section,
and its shared parts (modes, job hooks, caches, what never runs there) move
to a section both point at; `docs/runners-container.md` mirrors
`docs/runners-tart.md`. The package README, `AGENTS.md` (layout lines),
`README.md`, `docs/README.md` and the diagrams follow.

## Left to the builder

- The exact platform function list, and which helpers move into `lib.sh`.
- Whether `android.sh` gets a toolchain-only mode or the adapter installs the
  command-line tools itself.
- The parity tool list, and the Ubuntu package for each.
- The `systemd-creds` details (encrypted with the host key, or the TPM when
  present).
- Test file names and the fake helper's shape.

## Open questions

Nothing. Answered:

- The real run happens on a machine the owner has (x86_64 Ubuntu with
  `/dev/kvm`); its ssh host is asked for when step 3 is ready.
- Steps 1 and 2 merge when green. Steps 3 and 4 stay open, green, until the
  real run on that machine passes, so nothing unproven is released.
