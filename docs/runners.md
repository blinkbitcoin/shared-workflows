# Runners

## macOS billing

**On a private repo**, GitHub-hosted macOS runners bill at **10x** the Linux
rate. `test-e2e.yml`'s `ios` input therefore defaults to `false`, and `android`
defaults to `true` — the Android suite runs on `ubuntu-latest` at 1x. Turn iOS
on deliberately, per caller, once you have budgeted for it.

**On a public repo, standard GitHub-hosted runners are free, macOS included,**
so there is no billing reason to leave iOS off and it should be on. The default
stays `false` because it is the safe one for the private app repos this family
mostly serves — a default that silently spends money is worse than one that
silently skips a suite — but a public repo should set `E2E_IOS=true` and get
the coverage for nothing.

What remains true either way is wall-clock: iOS takes roughly three times as
long as Android, and public repos have their own concurrency caps on macOS
jobs. That is a scheduling argument, not a cost one, and it is why the
consumer guide's `ci.yml` runs iOS on pushes to `main` and keeps it off PRs
unless one carries the `e2e:ios` label.

A hung macOS job costs the same 10x for every minute it hangs, so the
steps that hang carry bounds below their job's: `build-ios.yml`'s
`Pod install` (10 minutes), `Fastlane ios build` (40) and
`Fastlane ios verify` (10) inside a 90-minute job, and `test-e2e.yml`'s
`Pod install` (20) and `Build iOS app` (45) inside a 60-minute one. The
`build-ios.yml` bounds are about twice the slowest normal run measured on the
template, so a hang is cut short and named instead of running out the job.

`macos-runner` (default `xcode-27`, the GitHub-hosted image that has the Xcode
this family pins; see "Platform versions" in the consumer guide) is a workflow input on every family member
that takes inputs at all — the exception is `pr-closed.yml`, which takes none —
so a caller can pin an older or newer image without editing this repo. Consumers that want a repo-wide override without touching every caller
workflow can instead read it from a repo variable:

```yaml
macos-runner: ${{ vars.WORKFLOWS_MACOS_RUNNER || 'xcode-27' }}
```

`WORKFLOWS_MACOS_RUNNER` is not read by any workflow in this repo directly — it's a
convention for the consumer's own caller workflows (see
`docs/consumer-guide.md`), which is why it's a repo *variable* the consumer
sets, not an input this repo defines a default for.

## Self-hosted runners

Nothing in this family requires self-hosting, but every `runs-on:` in the
reusable workflows is a plain input (`linux-runner`, `macos-runner`), so a
consumer can point them at self-hosted labels (e.g. `['self-hosted', 'linux',
'x64']` as a JSON array passed through the input, or a single label string) to
cut cost or get GPU-backed Android emulation. Three things change on
self-hosted:

- **The steps that would change the machine do not.** On GitHub's own
  runners, `free-disk` (`scripts/ci/free-disk.sh`) deletes preinstalled
  tooling and prunes every Docker image, `enable-kvm`
  (`scripts/ci/enable-kvm.sh`) writes a udev rule that opens `/dev/kvm` to
  every user, and the Playwright install
  (`scripts/web/playwright-install.sh`) runs `sudo apt-get` for the
  browsers' system packages (`--with-deps`). On a self-hosted runner
  (`RUNNER_ENVIRONMENT=self-hosted`, which the runner sets) those would be the
  machine's own files, images and devices, so `free-disk` skips with a log
  line, `enable-kvm` only checks that the job can use `/dev/kvm` and fails
  naming the fix when it cannot (the runner's user in the `kvm` group), and
  the Playwright install fetches the browsers alone. The machine's setup
  provides the rest: the `kvm` group and the browsers' system packages. Off
  a Linux GitHub Actions runner (`GITHUB_ACTIONS=true` and `RUNNER_OS=Linux`)
  `free-disk` and `enable-kvm` skip as well. `WORKFLOWS_FORCE_RUNNER_SCRIPTS=1`
  forces `free-disk`'s cleanup and the udev rule anyway, on any runner, for
  testing them in an actions-like container.
- `actionlint.yaml`'s `self-hosted-runner.labels` is empty in this repo (it
  never runs its own workflows on self-hosted runners), but a consumer with
  self-hosted labels needs its own `.github/actionlint.yaml` entry or
  `actionlint`/`shellcheck` (via `check.yml`) will flag the unknown label.

## A self-hosted Mac

A Mac of your own (a Mac mini, say) can take the iOS jobs in place of the
GitHub-hosted `xcode-27` image. The workflows expect what that image has, so
the machine must provide it:

- **A label of its own.** Register the runner with a custom label (`macmini`,
  for example), never `xcode-27` or `macos-latest`, which name GitHub-hosted
  images. `runs-on:` takes `macos-runner` as one label, so set the repository
  variable `WORKFLOWS_MACOS_RUNNER` to it, and every caller that reads
  `${{ vars.WORKFLOWS_MACOS_RUNNER || 'xcode-27' }}` moves together. The
  consumer's `.github/actionlint.yaml` lists the label under
  `self-hosted-runner.labels` (see above).
- **Xcode 27.2 at `/Applications/Xcode_27.2.app`.** That is the GitHub image's
  name for it, and the one `scripts/native/select-xcode.sh` looks for: an
  `Xcode.app` alone fails the job, naming the Xcodes it found. Install the
  iOS 27.2 simulator runtime too (`xcodebuild -downloadPlatform iOS`), since
  `scripts/e2e/ios-simulator.sh` picks only an iPhone on the pinned iOS SDK's
  runtime, and accept the Xcode licence once (`sudo xcodebuild -license accept`).
- **No approval-free runs from forks.** A pull request from a fork runs its own
  workflow code on the machine. Under the repository's Settings → Actions →
  General, require approval for every outside contributor's workflow run, and
  keep a public repository's pull requests off this runner altogether (there
  the hosted `xcode-27` is free anyway, as above).
- **A user of its own, with nobody signed in as it.** The release lane runs
  fastlane's `setup_ci`, which makes a temporary keychain and sets it as that
  user's default, so a person's own keychain must not live under the same user.
- **One signed iOS release build at a time.** `setup_ci`'s keychain has one
  fixed name and outlives the job, and the runners of one Mac share one macOS
  user, so two signed iOS builds at once import into the same keychain and the
  signing certificate stays on the machine after the job. Put an app's iOS
  release callers in one `concurrency` group, and give the Mac only one runner
  that takes signed iOS builds. A keychain of each build's own replaces this
  once a real signed build on such a Mac can prove it; no gate here signs.
- **Cleanup.** A hosted runner is thrown away after each job; this one is not.
  The jobs leave simulators, derived data, the CocoaPods and Gradle caches,
  and the mise and pnpm stores behind. Run the runner as a service, and add a
  nightly job outside the workflows that erases the simulators
  (`xcrun simctl shutdown all && xcrun simctl erase all`), deletes
  `~/Library/Developer/Xcode/DerivedData`, and prunes the caches over a size
  you choose. A job that runs out of disk fails in the middle of a build, not
  with a clear message. The setup in the next section does this for you: its
  job hooks clean before and after every job.

## Self-hosted macOS runner

A dedicated Apple Silicon Mac can run the iOS simulator E2E jobs. The scripts
under `scripts/runner/` set it up and keep it clean, and the app-tooling package
ships them, so an app sets its runners up without a clone of this repository;
no workflow changes, because an app only points its `macos-runner` input at the
runners' label.

### Modes

The runners themselves are a plug-in adapter's, chosen with `--mode`:

| Mode | What runs a job | How many at once |
|---|---|---|
| `host` (the default) | a GitHub runner directly on the Mac, under one macOS user | `--runners N`, no maximum |
| `tart` | a fresh Tart virtual machine per job, thrown away after it | at most 2, each sized with `--vm-cpus N` and `--vm-memory-gb N` (default: the Mac's cores and memory shared between them) |

`scripts/runner/host-setup.sh` does what every mode shares (the checks, keeping
the Mac awake, automatic updates off). What it does differently per operating
system is the platform layer's, `scripts/runner/platform/<platform>.sh`
(`macos.sh` on a Mac, chosen by `uname -s`), which it sources first; then it
sources `scripts/runner/adapters/<mode>.sh`, which defines `adapter_check`,
`adapter_setup`, `adapter_status` and `adapter_remove`, and names the
platforms the mode runs on in its `ADAPTER_PLATFORMS` line: a mode the
machine's platform has not is refused before anything changes. The helpers the
adapters and the job hooks share are in `scripts/runner/lib.sh`. The Mac
records its mode in `~/.macos-runner/mode`; setting up another one is refused
until `--remove` has run. Tart mode, its image and its GitHub App are described in
[`runners-tart.md`](runners-tart.md); the rest of this section is about both,
then host mode.

**Host mode, several runners.** Runner `i` (1, 2, ...) is named
`<name>-<i>` (`--name`, default the Mac's `hostname -s`) and lives in
`~/actions-runners/<i>` (`RUNNER_HOME`), with its own launchd service, its own
work directory (so its checkouts are its own), its own job hooks and its own
`.env`, which the runner hands to every job:

| Variable | Runner `i` | Read by |
|---|---|---|
| `RUNNER_INDEX` | `i` | the job hooks: the runner's busy mark |
| `WORKFLOWS_SIM_NAME` | `<name>-<i>` | `ios-simulator.sh pick` uses that simulator and no other; the job hooks erase only it |
| `WORKFLOWS_PORT_OFFSET` | `100 * (i - 1)`: 0, 100, 200, ... | the E2E scripts, which add it to Metro's port (8081, 8181, 8281, ...) and the mock API's (8082, 8182, 8282, ... or the `mock-api-port` input plus the offset) |

Runner 1 keeps the ports one runner always had. The block of ports `ports`
gives each checkout does not keep runners apart: it is derived off CI only, and
on CI every checkout keeps the base 8080, so the offset is what separates them. The `.env` holds the offset and
not the ports: `test-e2e.yml` sets `WORKFLOWS_MOCK_API_PORT` from its input at
job level, which beats a runner's `.env`, while no workflow sets the offset. A
setup run removes the port lines an earlier setup wrote. Each runner's simulator is an
iPhone created on the pinned iOS SDK's runtime (`ios-simulator.sh pick` takes a
device on no other, so a newer installed runtime is never used; a missing
pinned runtime stops the setup, and `scripts/setup/ios.sh` installs it), with
`xcrun simctl create <name>-<i> <iPhone device type> <runtime>`, the newest
device type `IOS_SIMULATOR_DEVICE_TYPE_PREFIX` matches; an existing device of
that name on that runtime is kept, and one on another runtime is deleted and
created again, unless that runner is running a job. Lowering `--runners` removes the runners past it: their
services are uninstalled, they are unregistered (with a removal token
`setup-macos-runner` mints), and their simulators and directories deleted.
The toolchain is installed once, from `~/actions-runners/toolchain`.

An iOS E2E job wants about four cores and 8 GB of memory (Xcode, the simulator
and Metro together), so the setup warns when `--runners` is more than a quarter
of the cores or one per 8 GB; it is allowed, but the jobs slow each other down.

Two things the runners still share, by design or by limit:

- **Maestro's iOS driver port.** Nothing to do: from Maestro 2.x (the pinned
  `MAESTRO_VERSION`), `maestro test` asks the system for a free port for its
  XCTest driver unless `--driver-host-port` names one, so two runners never
  meet there.
- **The mock API's address in the app.** Each runner's mock API listens on its
  own port, but `build-ios` and `ios` are separate jobs that can land on
  different runners, so no port is built into the `.app` and the iOS cache key
  is the same on every runner. The app is told its ports when it is launched:
  `app-launch.sh` passes `-WORKFLOWS_MOCK_API_PORT` and `-WORKFLOWS_METRO_PORT`
  as launch arguments (and `-RCT_jsLocation` to a debug app launched without the
  dev client, bare or Expo), and the
  Maestro suite gets both as variables for a flow's `launchApp` (the mock API
  port empty when the mock API is off); `make test-launch-arguments` proves
  both routes on a real simulator. An app reads
  the port with React Native's `Settings.get` on iOS
  ([consumer guide](consumer-guide.md#running-beside-other-jobs-on-a-self-hosted-mac)).
  An app that ignores it still calls its built-in port (8082) from every
  runner, so it works only on runner 1, whose offset is 0. On runner 2 and up
  it fails even with no other job running: the mock API listens on 8182 or
  above and nothing answers the app at 8082, and when runner 1 runs a job at
  the same time the app reaches runner 1's mock API instead. Giving such an
  app one runner of several does not help unless that runner is runner 1. The
  app has to take the ports it is told: `Settings.get` on iOS, and every
  flow's `launchApp` passing `${WORKFLOWS_MOCK_API_PORT}` on (the consumer
  guide shows both). Until it does, run its E2E jobs on hosted runners or on a
  Mac set up with `--runners 1`.

**Requirements.**

- Apple Silicon (arm64).
- A dedicated macOS user for the runners, set to log in automatically (System
  Settings, Users and Groups, Automatically log in as). The simulator needs a
  logged-in GUI session, and each runner service is a LaunchAgent in it.
- FileVault off, so the automatic login happens after a restart instead of the
  Mac waiting at the login window.
- At least 150 GB free on `/` at first setup.
- Xcode installed, selected and past its first launch, with the pinned iOS
  SDK's simulator runtime (host mode; the previous section names both;
  `scripts/setup/ios.sh` checks this and prints the commands that need an
  administrator password). The host setup also checks that
  `/Applications/Xcode_<version>.app` exists for the pinned version, the name
  the iOS jobs select by, and fails otherwise.
- Remote Login on (System Settings, General, Sharing), with your ssh key in the
  runner user's `~/.ssh/authorized_keys`.

**Once, at the Mac's screen:** create the runners' user, set it to log in
automatically, turn FileVault off and Remote Login on, and log in as that user
once, so the GUI session exists. Everything after that is done from your laptop.

**Set it up from your laptop** with `pnpm exec setup-macos-runner`, from an
app that has the app-tooling package installed. In host mode, log in with `gh`
as someone who may register runners (an organisation owner, or a repository
admin for a repository runner); an organisation's tokens also need the
`admin:org` scope on that login, which `gh auth login` does not ask for by
default (`gh auth refresh -h github.com -s admin:org` adds it); tart mode needs no `gh` login, because each
slot registers its runner itself with a GitHub App
([`runners-tart.md`](runners-tart.md)), and `--status` never uses `gh`:

```sh
pnpm exec setup-macos-runner <host> https://github.com/<organisation> --runners 2 --yes
# a repository runner: https://github.com/<owner>/<repository>
# optional: --mode host|tart --labels macos-runner,big --name mac-one --group <runner group>
# tart mode only: --vm-cpus N --vm-memory-gb N, each virtual machine's size
```

A contributor runs `scripts/runner/remote-setup.sh` with the same arguments from
a checkout of this repository: `setup-macos-runner` is the package's copy of
that script, and both do the same thing.

`REMOTE_SETUP_PLATFORM` names the system of the machine it sets up, `macos` or
`linux`: `setup-macos-runner` sets it to `macos`, and run from a checkout the
script defaults to `macos`. A machine running another system is refused before
anything ships, naming the command for it. On `linux` the machine is checked
before anything ships, too: it must be x86_64 and have a `/dev/kvm` the
Android emulator can use (one that only its group opens is fine: the setup on
the machine adds the user to that group). `--no-android-e2e` is the deliberate
way past both, for a machine that runs no Android E2E. Setting up a Linux
machine itself arrives with `setup-linux-runner`.

`<host>` is anything `ssh` accepts: an alias from `~/.ssh/config`, or
`user@host`. Without `--mode` it keeps the mode the Mac is set up in (host on a
new Mac); without `--runners`, in host mode, the number of runners the Mac has
(1 on a new Mac), and in tart mode the count its `runner.env` holds. It packs `runner/`, `lib/` and `setup/` from where it runs (the
installed package, or the checkout's `scripts/`) into a tarball, copies it to
the Mac with `scp` (the Mac needs no access to GitHub for it), mints with your
`gh` login a registration token only while a runner is unregistered and a
removal token only when one is to go (tart mode needs neither), runs
`host-setup.sh` (below) there over `ssh -t`, so its questions reach you without
`--yes`, and then checks the runners. The tokens go to the Mac as the
environment variables `LC_RUNNER_REGISTRATION_TOKEN` and
`LC_RUNNER_REMOVAL_TOKEN`, each also under its previous name,
`LC_MACOS_RUNNER_REGISTRATION_TOKEN` and `LC_MACOS_RUNNER_REMOVAL_TOKEN`, which
is all a Mac still on the previous runner files reads: `--remove` ships nothing
and runs the `host-setup.sh` already there (`ssh -o SendEnv`; macOS's sshd accepts
`LC_*` by default, through `AcceptEnv LANG LC_*` in
`/etc/ssh/sshd_config.d/100-macos.conf`, and a Mac whose sshd does not drops
them, which the setup's missing-token error names), never as an argument, so
neither your laptop's process list nor the remote command line shows them. On
the Mac `host-setup.sh` takes them out of the environment it passes on, so no
program it starts inherits them, and `config.sh` has its token as an argument
while it runs. They are not secret from the Mac's own user, though: macOS keeps
a process's starting environment readable to that user and to root (`ps -E`),
so the remote shell and `host-setup.sh` show them for the setup's lifetime,
and in host mode that user is the one every runner's jobs run as. They last an
hour. In tart mode it reads each slot's state
on the Mac over ssh until every slot is loaded and its latest just-in-time
registration succeeded, and exits 1 with the slot's error line when one failed
([`runners-tart.md`](runners-tart.md), "How the setup is verified"). In host
mode it checks two things. That each service runs in
the logged-in screen session, where the simulator works: if not, it warns and
exits 0 (reboot the Mac, and automatic login starts it there; or log in at the
screen and run `cd ~/actions-runners/<i> && ./svc.sh stop && ./svc.sh start`
from Terminal, which is in that session). And that GitHub lists every runner as online within 60 seconds
(`REMOTE_SETUP_WAIT_SECONDS`): if not, it exits 1 and points at
`~/Library/Logs/actions.runner.*/` on the Mac. `RUNNER_HOME` (default
`actions-runners`, relative to the Mac's home, or absolute) moves the runners.

Each runner's service is a LaunchAgent in the logged-in screen session's
launchd domain, `gui/<uid>`. The setup runs over ssh, whose own domain is not
that one, so it never uses `svc.sh start`, `stop` or `status`, which act on the
caller's domain: it reads a service's state with
`launchctl print gui/<uid>/<label>`, restarts it with `launchctl kickstart -k`
and loads it with `launchctl bootstrap gui/<uid>`, the label taken from the
runner's `.service`. A runner restarts only when its `.env` or `.path`
changed, which it reads at start, not for a changed hook, which it reads for
every job; and never while it runs a job (its busy mark, below, is under a day
old): the restart then waits, recorded in its `.restart-pending`, for the next
run. Lowering `--runners` likewise skips a busy runner with a warning, and the
next run removes it; `--remove` removes every idle runner, keeps a busy one
and the toolchain, and fails naming it.

**Where the files land on the Mac.** The tarball is unpacked into
`~/macos-runner/<version>`, and `~/macos-runner/current` points at it;
`host-setup.sh` runs from `~/macos-runner/current/runner/`.
`REMOTE_RUNNER_HOME` (default `macos-runner`, relative to the Mac's home) moves
them. The version is the package's version when it runs from the package, and
`git describe --always --dirty` in a checkout: a tag and the commits since it
when there is one, then the short commit, and `-dirty` when the checkout has
uncommitted changes, which are shipped too (it says so). After a successful
setup the newest two versions stay, the active one and the one before it, and
older ones are deleted; nothing else there is touched (tart mode keeps its
runners in `~/macos-runner/tart`, and an Xcode archive copied from the laptop
in `~/macos-runner/xcode`). The job hooks are copied out of it into each
runner's directory, so a deleted version never breaks a running runner.

**Upgrade** by bumping the app-tooling package in the app and running the same
command again: it ships the new version, mints no token for registered runners,
and `host-setup.sh` changes only what drifted. The runners on the Mac follow
the package version the app pins.

```sh
pnpm exec setup-macos-runner <host> --status
```

prints the version active on the Mac and what `host-setup.sh --status` prints:
the mode, and from the adapter each runner's name, state (running, stopped, or
no service), whether its service is in the GUI session, whether it is running a
job, its last job's result (from its newest `_diag/Worker_*.log`) and the size of
its work directory, then the free disk and the sizes of the three kept caches
(below). It changes nothing and needs no token.

```sh
pnpm exec setup-macos-runner <host> https://github.com/<organisation> --remove
```

runs `host-setup.sh --remove`, which calls the adapter's `adapter_remove`: in
host mode it stops and uninstalls each service, unregisters each runner with a
removal token minted by your `gh` login, and deletes their simulators, their
directories and the toolchain directory. The files in `~/macos-runner`, what
mise installed, Xcode and the caches stay. To move from a scratch repository to
the organisation, remove it with the repository's URL, then set it up again
with the organisation's; to change mode, remove it, then set it up with the
other `--mode`.

**What runs on the Mac.** `scripts/runner/host-setup.sh` is what
`remote-setup.sh` runs; run it directly when you sit at the Mac, as the
runners' user, from `~/macos-runner/current` (`bash runner/host-setup.sh`) or
from a checkout of this repository. In host mode it needs a registration
token while a runner is unregistered, from the Runners page of the
organisation's or repository's Settings, Actions, Runners, "New self-hosted
runner", or:

```sh
gh api -X POST orgs/<organisation>/actions/runners/registration-token --jq .token
# a repository runner: repos/<owner>/<repository>/actions/runners/registration-token
# to unregister (--remove, or a lower RUNNER_COUNT): .../actions/runners/remove-token
```

A token lasts an hour.

```sh
RUNNER_URL=https://github.com/<organisation> \
RUNNER_REGISTRATION_TOKEN=<token> RUNNER_COUNT=2 \
  bash scripts/runner/host-setup.sh --yes
bash scripts/runner/host-setup.sh --status
RUNNER_REMOVAL_TOKEN=<token> bash scripts/runner/host-setup.sh --remove
```

`scripts/runner/host-setup.sh` checks the machine (arm64, disk, automatic
login, a GUI session), runs the adapter's check before it changes anything,
keeps the Mac awake (`pmset`), turns off automatic macOS updates and hands over
to the adapter. The host adapter installs the toolchain and checks Xcode through
`scripts/setup/toolchain.sh` and `ios.sh` (with the node, pnpm and Ruby pins of
`lib/versions.sh`, `RUNNER_NODE_VERSION` and its two siblings, the same as this
repository's `.mise.toml`), installs the actions runner pinned
in `packages/app-tooling/versions.json` (`ACTIONS_RUNNER_VERSION`, its
checksum verified, downloaded once for every runner), and for each runner its
job hooks, simulator and `.env`, registers it and starts it as a service.
Optional: `RUNNER_MODE` (`host` or `tart`), `RUNNER_COUNT` (default: in host
mode the highest runner directory there is, 1 on a new Mac; in tart mode, the
count `runner.env` already holds),
`RUNNER_NAME` (the prefix, default `hostname -s`), `RUNNER_LABELS` (default
`macos-runner`, comma-separated for more), `RUNNER_GROUP`, `RUNNER_HOME`
(default `~/actions-runners`; an absolute path, neither `/` nor the home
itself, and only its numbered directories holding a `config.sh` are runners
the setup may delete), `RUNNER_MIN_FREE_GB` (default 60) and the three
cache caps below. Without `--yes` it asks before each change. Run it again any
time: on a ready Mac it changes nothing and prints only `ok` lines, and once
the runners are registered it needs no token.

**Point an app at it** with the repository variable
`WORKFLOWS_MACOS_RUNNER=<label>` (`macos-runner` by default), which the caller
passes as `macos-runner` (above).
Add the label to the app's `.github/actionlint.yaml` (previous section).

**What the job hooks clean.** `scripts/runner/job-cleanup.sh`, copied with
`lib.sh` and the platform layer (`platform/macos.sh` on a Mac) into each
runner's `hooks/`, runs before and after every job, through the wrappers
`hooks/job-started.sh` and `hooks/job-completed.sh`, which export
`RUNNER_PLATFORM` to name that layer. Each job starts on a
machine as clean as a hosted runner, except for the toolchain, Xcode, the
simulator runtimes and three caches kept warm between jobs.

Cleaned every job:

- the runner's own simulator (`WORKFLOWS_SIM_NAME`) shut down and erased, by
  the identifier of the available device of that name, or, without it, every
  simulator (the runtimes and device definitions stay); the setup deletes the
  unavailable devices, whose runtime went, before it creates one;
- the CoreSimulator caches and Maestro's test output, which the runners share
  (below);
- after the job, its `RUNNER_TEMP` and its workspace;
- this user's entries in `$TMPDIR` older than a day (Metro and haste caches),
  which the runners share too (below); with no `TMPDIR`, none.

Kept between jobs, each measured with `du -sk` and emptied, alone, once it
grows past its cap (whole gigabytes, set in the runner's `.env`):

| Cache | Setting | Default |
|---|---|---|
| The pnpm store | `RUNNER_PNPM_STORE_CAP_GB` | 20 |
| CocoaPods' download cache (`~/Library/Caches/CocoaPods`) | `RUNNER_COCOAPODS_CAP_GB` | 10 |
| Xcode's DerivedData | `RUNNER_DERIVED_DATA_CAP_GB` | 30 |

The host adapter writes the three settings to each `.env` (from the
environment, or the defaults) and keeps every other line there. A cache `du`
cannot measure is left alone and reported. A malformed setting fails the next
job at its start; after a job it is a warning, and that cache is left alone.

**Several runners, one set of caches.** The runners share `$HOME`, so the
hooks keep out of each other's way. Each runner marks itself busy at the start
of a job, in `~/.macos-runner/busy/<RUNNER_INDEX>` (its process id and the
time), and clears the mark when the job completes; a mark more than 24 hours
old, or older than the last boot, is stale and passed over. What the runners share (the three kept caches,
DerivedData among them, the CoreSimulator caches, Maestro's test output and
`$TMPDIR`, where a day-old `metro-cache` may be another runner's live one) is
emptied only while the hook holds `~/.macos-runner/cache-lock`, a directory
`mkdir` either makes or fails to, holding the hook's process id, and no other
runner is busy. Otherwise a cache over its cap is skipped, with a log line,
until a hook finds the Mac idle. The lock is held only for the busy mark's
write and those shared deletions, never for a runner's own simulator or
workspace. The busy mark is written under the same lock, so no job starts
while a cache is being emptied: a hook waits up to
`RUNNER_CACHE_LOCK_WAIT_SECONDS` (default 600) for it, and a start that still
cannot have it fails the job (re-run it) rather than start beside the
emptying; a completion leaves the shared caches alone instead. A lock whose
process has exited, or that is older than the last boot, was left by a hook
that died and is taken over: moved aside, then judged again where it was
moved, so that of two waiters taking it over at once only one removes it,
and the other gives back the live lock its move carried off. The setup's
busy check (`host-setup.sh`, before it restarts or removes a runner) passes
over a stale mark the same way.

Because these caches stay warm, the workflows skip their `actions/cache` steps
for them on a self-hosted runner (`runner.environment == 'self-hosted'`): the
setup action's "Cache pnpm store", `test-e2e.yml`'s "Restore CocoaPods" and
"Save CocoaPods", and `build-ios.yml`'s "Cache CocoaPods". On a cache miss those would upload the whole local store,
other repositories' packages included. The iOS app cache still applies there;
when it misses, `pod install` rebuilds `ios/Pods` from the warm download cache.

The hooks delete only inside `$HOME` and the runner's `_work` (and the user's
own old entries in `$TMPDIR`). Before a job, if `/` has less than
`RUNNER_MIN_FREE_GB` free after cleaning, all three kept caches are emptied
(when no other runner is busy); if it is still short, the job fails at once,
naming the free space and what to remove, or which runner kept the caches:
clearer than a build dying halfway with a full disk. After a job, a cleanup
problem is a warning; it never fails a job that passed.

**Remove or upgrade the runners.** The runners update themselves;
`host-setup.sh` never replaces a registered runner. To move to a new pin, or to
take the Mac out of service, run `setup-macos-runner <host> <URL> --remove`
(above; it mints a removal token only when a runner is registered), or at the
Mac `host-setup.sh --remove` with a removal token; then, to
come back, run `setup-macos-runner` again, which mints a new registration
token, or `host-setup.sh` with one.

**Security.** Jobs share one machine and, in host mode, one user's rights, so
one job can read what another left, and anyone who can run a workflow on the
runners can run code on the Mac. Use it only for private repositories, or a
runner group limited to them; never for a public repository, where a pull
request from a fork could run on it. Put no signing keys, App Store Connect
credentials or other secrets on the Mac, and keep the jobs that need them
(`build-ios.yml`, `publish-store.yml`) on hosted runners.

## KVM (Android emulator, Linux)

`enable-kvm.sh` installs a udev rule so the `/dev/kvm` node is group-writable
before `ReactiveCircus/android-emulator-runner` starts — without it the
emulator falls back to software rendering and both the AVD "bake" step and the
suite itself get much slower and less reliable. GitHub-hosted `ubuntu-latest`
runners already have KVM available at the hardware level; this script only
adjusts permissions, it doesn't nest virtualization. If you point `android` at
a self-hosted runner, KVM must already exist on the host (nested
virtualization inside most cloud VMs does not expose `/dev/kvm`) and the
runner's user must be in its group: there the script changes nothing, and
fails naming the fix rather than letting the emulator silently degrade.

On a self-hosted runner `test-e2e.yml`'s `android` job skips its system image
and AVD cache steps: the image stays in the machine's SDK and the virtual
device in `~/.android/avd`, so the snapshot is baked once and reused
(`scripts/e2e/avd-warm.sh` bakes again only when the device lacks its boot
snapshot or was made for another AVD cache key, [cache keys](cache-keys.md)).
The `Emulator port` step (`scripts/e2e/emulator-port.sh`) hands both emulator
steps the runner's `WORKFLOWS_EMULATOR_PORT` from its `.env` (5554 when unset;
even, 5554 to 5584, the range `android-emulator-runner` accepts) and a device
name made from it (`test` at 5554, else `test-<port>`): the action keeps every
device in `~/.android/avd` whatever `ANDROID_AVD_HOME` says, so two runners of
one user need a name each. Every adb server on the machine sees every
emulator, so the `.env` also sets `ANDROID_SERIAL=emulator-<port>`: adb reads
it itself, and `android-maestro.sh` passes it to Maestro as `--device`, as
`ios-maestro.sh` passes the simulator's `--udid`.

## Disk space (Linux)

`free-disk.sh` removes `/usr/share/dotnet`, `/opt/ghc`, `/usr/local/.ghcup`,
all but the newest Android NDK version under
`/usr/local/lib/android/sdk/ndk`, and prunes every Docker image no container
uses (`docker image prune -af`) — all of it pre-installed tooling the Android
jobs never use. It does this on GitHub's own runners only: on a self-hosted
one it skips, because there those are the machine's own. It runs first in two jobs:
`test-e2e.yml`'s `android` job, before Maestro install, KVM setup or the
emulator (the disk-heaviest job in the family: system image + AVD + APK +
emulator + Maestro CLI can otherwise exhaust a standard runner's ~14GB free),
and `build-android.yml`'s `build` job, before anything is installed or built. It prints `df -h /`
before and after so a disk-pressure failure is diagnosable straight from the
job log without downloading anything.

## Android NDK downloads (Linux)

A React Native Android build asks for NDK versions the runner image does not
ship, and Gradle downloads them while it configures the project, on every
build. On the template (React Native 0.86.3, Expo SDK 57) in October 2026:

| NDK | Asked for by | Why that version |
| --- | --- | --- |
| `27.1.12297006` | `:app` | React Native's `ndkVersion` (`react-native/gradle/libs.versions.toml`), which the prebuild template's `app/build.gradle` reads as `rootProject.ext.ndkVersion` |
| `27.0.12077973` | `:expo-updates` | it has a CMake build and sets no `ndkVersion`, so it gets the Android Gradle Plugin's default; the plugin is React Native's (`agp = "8.12.0"` in `@react-native/gradle-plugin`), not a version the app declares |

`ubuntu-24.04` (images 20260927 and 20261004 both did this) ships `27.3.13750724` (the default),
`28.2.13676358` and `29.0.14206865`, so neither is there. The two installs
took at most 25 and 17 seconds of an 11 to 14 minute Gradle build. The
download is not retried: a corrupt archive fails the build during project
configuration with `Error on ZipFile unknown archive` and
`InstallFailedException: Failed to install the following SDK components:
ndk;<version>`. Re-run the job. This is the same failure
`scripts/ci/android-sdk-install.sh` retries for the emulator's packages.

Nothing here pre-installs or caches these NDK versions. They belong to the app's
React Native and Gradle plugin and move with them, the AGP default can only be
read out of the plugin's jar, and caching both would add about 2 GB to a
repository cache that is already full. If the failure becomes frequent, the
fix is to install the versions Gradle will ask for through
`android-sdk-install.sh` before the Gradle step.
