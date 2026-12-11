# Self-hosted macOS runner: the tart mode

`setup-macos-runner --mode tart` (or `scripts/runner/remote-setup.sh`) turns
a Mac into ephemeral GitHub runners: each job gets a fresh Tart virtual
machine cloned from a runner image, and the machine is deleted when the job
ends. At most two run at once. [`runners.md`](runners.md) has the host mode,
which runs the jobs directly on the Mac, and what both modes share.

**It is for E2E jobs, never signing.** Keep `build-ios.yml` and every
`publish-*` workflow on hosted runners: no signing key or App Store Connect
credential belongs on this machine.

```
the Mac, a logged-in user                          GitHub
+---------------------------------------------+    organisation or repository
| LaunchAgent macos-runner.tart.slot1          | -- one just-in-time runner per job -->
|   clone image, boot, run one job, delete     |
| LaunchAgent macos-runner.tart.slot2          | --> (label: RUNNER_LABELS)
| LaunchAgent macos-runner.tart.disk-clean     |
| Tart image macos-runner-<Xcode>-<date>-<sha> |
| RUNNER_HOME (~/macos-runner/tart)            |
+---------------------------------------------+
```

## Why at most two

Apple's macOS licence allows two macOS virtual machines on one Mac, on top of
the Mac's own system, and the Virtualization framework refuses to start a
third. `--runners` above 2 is refused before anything changes.

## What you need

- **An Apple Silicon Mac** used for nothing else, with at least 32 GB of RAM
  (64 GB recommended) and a 1 TB disk. Each virtual machine's size is set
  from the laptop, or worked out from the Mac ("Sizing the virtual machines"
  below).
  The checks the host mode makes apply too: automatic login of the runner's
  user, a GUI session, sleep and automatic updates off.
- **mise** (`brew install mise`): the mode installs node and Packer through
  it, at the pins of `packages/app-tooling/versions.json`.
- **Xcode as a `.xip`**, downloaded by you from
  <https://developer.apple.com/download/all/> and kept under Apple's name,
  `Xcode_<version>.xip`, at the version `packages/app-tooling/versions.json`
  pins (`ios.xcode`, 27.2 today, so `Xcode_27.2.xip`): every iOS job runs
  `scripts/native/select-xcode.sh`, which stops on a machine without
  `/Applications/Xcode_27.2.app`, and the image installs the archive's Xcode
  as `/Applications/Xcode_<version>.app`, the version read from the file
  name, so the setup's check and `image-build.sh` refuse an archive of any
  other version before anything is built. Nothing here signs in with an
  Apple ID. It is needed only when the image is built.
- **A GitHub App** that registers the runners. Each job registers a
  just-in-time runner that exists for that job alone, so no registration token
  is needed and nothing long-lived is registered.
  - For an organisation URL: the organisation permission "Self-hosted
    runners", read and write, and nothing else. Install it on the
    organisation only, with repository access set to selected repositories.
  - For a repository URL: the repository permission "Administration", read
    and write, installed on that repository only.
  - Note the App identifier and the installation identifier, and download a
    private key. The key can register a runner into any runner group the App
    reaches, so treat it as an organisation credential: revoke it on the App's
    page if the Mac is lost.
- **For an organisation, a runner group** limited to the selected private
  repositories, with "Allow public repositories" off, so a fork's pull
  request can never reach the Mac. Pass its name as `--group`; without one,
  the runners join the default group.

## Setting it up

From the laptop, once:

```sh
RUNNER_APP_ID=<App identifier> RUNNER_APP_INSTALLATION_ID=<installation identifier> \
RUNNER_XCODE_XIP=/path/to/Xcode_27.2.xip \
  pnpm exec setup-macos-runner <host> https://github.com/<organisation> \
  --mode tart --runners 2 --labels macos-runner --group ios-e2e
```

`RUNNER_XCODE_XIP` is a path on the laptop or on the Mac. A file on the laptop
is copied to `~/macos-runner/xcode/` on the Mac (once: a copy of the same size
there is kept), and the setup reads it from there; any other path is passed on
as a path on the Mac. `RUNNER_IMAGE` names an image already on the Mac to use
instead of building one. No registration token is minted: the slots register
through the App. Without `--runners`, a later run keeps the count `runner.env`
holds; without `--mode`, the mode the Mac is set up in.

### Sizing the virtual machines

`--vm-cpus N` and `--vm-memory-gb N` (whole numbers, at least 1; tart mode
only, refused with any other mode, `--status` or `--remove`) give each slot's
virtual machine its CPUs and GB of memory. They are written to `runner.env` as
`RUNNER_VM_CPU` and `RUNNER_VM_MEMORY_GB`, and a later run without them keeps
those values. When neither a flag nor `runner.env` gives one, the setup works it
out on the Mac from `sysctl -n hw.ncpu` and `hw.memsize`:

- CPUs per virtual machine = max(1, floor((cores - 2) / slots));
- memory per virtual machine = max(1, floor((memory in GB - 8) / slots)).

That leaves two cores and 8 GB to macOS and Tart: a 12-core 32 GB Mac gives two
slots 5 CPUs and 12 GB each, and one slot 10 and 24. The setup stops, naming
the largest size that fits, when the slots together want more CPUs than the Mac
has cores, or more memory than it has less 4 GB; a size kept for one slot can
be too large for two, so raising `--runners` may need smaller sizes passed with
it. Under 4 CPUs or 8 GB per virtual machine it warns that iOS builds will be
slow. Each slot reads `runner.env` before every job, so a new size applies from
the next job on.

**Tart mode needs no `gh` login** on the laptop, for the setup, `--status` or
`--remove`: nothing it does uses a registration or removal token. Only `ssh`
and `scp` to the Mac are needed.

**How the setup is verified.** After `host-setup.sh` succeeds, the laptop
reads each slot's state on the Mac over ssh, every two seconds for up to
`REMOTE_SETUP_WAIT_SECONDS` (default 300 in tart mode, where each slot clones,
boots, connects to and mounts a virtual machine before it counts; two guests
booting at once on a first setup, after an image build or after the agents
reload commonly take 30 to 90 seconds), until every slot's agent is loaded,
its latest registration (`slot<i>.last-register`, below) succeeded, and it
has started that runner in its virtual machine (`slot<i>.ready`, written once
the shared cache is mounted and writable there), after which the runner waits
for a job. A registration that failed during this setup, from a wrong App
identifier, installation identifier or key, fails the run at once with exit 1
and the slot's error line, the one its log holds. So does a failure after the
registration, in the clone, the boot or the cache mount (`slot<i>.last`):
such a slot would take no job at all, so the setup does not report success
while it fails. One that failed before the setup is waited out, since the
setup may have fixed it; if nothing newer replaces it in time, or a slot never
loads, never registers (its waiting reason is shown) or never starts its
runner, the run exits 1 too. A slot that registered and was still starting
its virtual machine when the wait ran out gets its own warning, since it may
yet come up: `--status` shows whether it did, and a larger
`REMOTE_SETUP_WAIT_SECONDS` waits longer. When `gh` is
installed and logged in, the same wait also looks on GitHub for a runner named
`<RUNNER_NAME>-slot*` or carrying every label in `RUNNER_LABELS`. Finding none
is only a warning: a just-in-time runner is listed only while its registration
or job is live, so between jobs that is normal. Without a `gh` login the run
prints one line saying it skipped that check.

`host-setup.sh` on the Mac checks everything before it changes anything
(`adapter_check`), and stops with the command to run at the first thing it
needs from you:

1. **The App identifiers.** Passed once, they are kept in
   `RUNNER_HOME/runner.env`; later runs read them from there.
2. **The App's private key**, which goes into the login keychain and never
   into a file. The check prints the command; run it on the Mac (at the
   screen or over ssh), then delete the `.pem`:
   `security add-generic-password -U -s macos-runner-github-app -a "<App identifier>" -w "$(base64 -i <key.pem>)"`.
   The key, in base64, is in `security`'s arguments while it runs, for a
   moment, where another process on the Mac could read it from the process
   list: run it while no one else is logged in to the Mac. (`security`'s own
   prompt, `-w` given no value, would keep it out of the arguments, but it
   cuts a value as long as a key short.)
   `scripts/runner/tart/github-app.sh` signs the App's token request from the
   keychain through a pipe.
3. **The Xcode archive**, when no image is built yet.

The setup runs over a non-login ssh, whose `PATH` holds only the system's
directories: it finds `mise` where it installs itself (`~/.local/bin`,
`/opt/homebrew/bin`, `/usr/local/bin`) and runs node through
`mise exec -C RUNNER_HOME`, which reads the pins in `RUNNER_HOME/.mise.toml`.

Then `adapter_setup` installs the pinned Tart (its checksum checked), makes
`RUNNER_HOME` and its key, writes `runner.env`, installs node and Packer
through mise, copies the scripts the agents run into `RUNNER_HOME/scripts/`,
builds the image if `runner.env` names none that exists, installs the log
rotation, and loads one LaunchAgent per slot (`ProcessType` `Interactive`, so
launchd does not throttle the virtual machine's CPU and disk as it does a
background job) and the hourly cleaner (`Background`). A second
run on a ready Mac prints only `ok` lines. A changed script reloads the agents,
which cancels a running job, so the setup asks before it replaces the scripts
(`--yes` agrees); a changed setting does not, because each slot reads
`runner.env` again before every job. A script the agents run that is missing
or empty in the shipped files stops the setup before anything is replaced.

### What lives where

| Path | What |
|---|---|
| `RUNNER_HOME/runner.env` | `KEY=value` lines every slot reads before each job: the URL, name prefix, labels, group, count, image, App identifiers, the free-space gate, the cache caps and the machine size |
| `RUNNER_HOME/.mise.toml` | node and Packer, the agents' tools |
| `RUNNER_HOME/scripts/` | the copies of `slot.sh`, `disk-clean.sh`, `github-app.sh` and their libraries that launchd runs |
| `RUNNER_HOME/cache/` | the shared cache: `pnpm-store/` and `cocoapods/`, mounted into every machine at `/opt/runner-cache` |
| `RUNNER_HOME/state/` | per slot: the machine it holds (`slot<i>`, written before it looks at the cache, which is its claim), why it waits (`slot<i>.waiting`), its latest outcome (`slot<i>.last`: `succeeded <time> <machine>` or `failed <time> <message>`), its latest registration (`slot<i>.last-register`: `ok <time>` or `failed <time> <message>`, never the configuration) and when its runner last started (`slot<i>.ready`: `ready <time> <machine>`), each time in UTC; and the cleaner's `disk-clean.lock` and `cache-cleaning` marker |
| `RUNNER_HOME/ssh/id_ed25519` | the key the image trusts; the slots log in to each machine with it |
| `~/Library/Logs/macos-runner/` | `slot<i>.log`, `disk-clean.log`, and launchd's own `slot<i>.launchd.log` |
| `/etc/newsyslog.d/macos-runner-tart.conf` | rotation of the slot and cleaner logs |

## The image

`scripts/runner/tart/image-build.sh` runs Packer on
`scripts/runner/tart/runner.pkr.hcl`, which starts from Cirrus Labs' plain
macOS image, `RUNNER_BASE_IMAGE`, pulled by its digest alone
(`RUNNER_BASE_IMAGE_SHA256`; Tart accepts `name@sha256:...` or `name:tag`,
never both, so the tag it was read from is kept beside it as
`RUNNER_BASE_MACOS_VERSION`; no GitHub release dates that tag, so it is moved
by hand, while `make check-dependency-age` watches the runner, Tart, Packer
plugin and Homebrew pins through their releases). Inside the build,
`scripts/runner/tart/vm-provision.sh`:

1. expands the uploaded `.xip`, checks the app's version against the file
   name, moves it to `/Applications/Xcode_<version>.app`, selects it, accepts
   the licence, runs its first launch, downloads the iOS platform
   (`xcodebuild -downloadPlatform iOS`) and deletes the `.xip`;
2. installs the pinned Homebrew from its release package, checksum checked;
3. reads Homebrew's environment, then runs `scripts/setup/toolchain.sh`
   (mise trusts the toolchain's `.mise.toml`, then installs node, pnpm and
   Ruby at the runner pins) and `scripts/setup/ios.sh`;
4. installs the pinned GitHub Actions runner and writes its `.env` (the pnpm
   store and CocoaPods cache on the shared mount, and the image's name) and
   its `.path` from a login shell, since a just-in-time runner never runs
   `config.sh`, which would write it;
5. trusts the host's key and turns password ssh off.

The image is named `macos-runner-<Xcode>-<date>-<inputs>`, where `<inputs>`
starts a SHA-256 over every file it is built from. The build takes an hour or
more and about 100 GB the first time; its output is kept in
`RUNNER_HOME/build.log`.

**A new image** (a new Xcode, or a pin moved): set `RUNNER_IMAGE=` empty in
`runner.env` and run the setup again at once with `RUNNER_XCODE_XIP` naming
the `.xip` of the Xcode `versions.json` now pins; until
it runs, each slot stops at its next iteration with an error in its log, and
launchd starts it again. The build boots a virtual machine of its own, and
every loaded slot keeps one running while it waits for a job, so with two
slots the build's would be a third, which the Virtualization framework
refuses. So the setup asks, then unloads the slot agents (a job running at
that moment is cancelled; run it when none is), waits for their machines to
be deleted, builds, and loads the slots again. No job runs on the Mac during
the build, an hour or more; the next job clones the new image. The hourly
cleaner then keeps the current image and the most recently used other one,
and deletes the rest.

## How a slot runs a job

`scripts/runner/tart/slot.sh <i>` loops, each iteration in named phases:

- **Recover** deletes any machine of its own a crash left.
- **Gate** checks the free space. Below `RUNNER_MIN_FREE_GB` it runs the
  cleaner, and if the space is still short it takes no job: it prints an
  `::error::` line, records `low disk` as its waiting reason and tries again
  after `RUNNER_RETRY_SECONDS`. No runner is registered meanwhile. Otherwise
  it measures the shared cache, and runs the cleaner when a directory is over
  its cap: here, between jobs, the slot holds no claim.
- **Shared cache** writes the slot's state file, its claim, and only then
  looks for the cleaner's `cache-cleaning` marker, waiting (without the
  claim) while there is one. The cleaner writes its marker before it looks
  for a claimed or running slot, so of a slot and a cleaner starting
  together one always sees the other, and a cache is never emptied under a
  job. A cleaner that finds a slot busy leaves its marker up, so the slots
  drain to it one job at a time.
- **Register** mints a just-in-time configuration for the runner
  `<RUNNER_NAME>-slot<i>-<time>-<process>-<iteration>`, and records the
  outcome in `slot<i>.last-register`: `ok <time>`, or `failed <time>` and the
  last line `github-app.sh` printed on stderr.
- **Clone** clones and sizes the machine; the state file is already there,
  so a crash mid-clone still leaves its name for the next Recover.
- **Boot** starts it with the shared cache as a virtiofs share,
  `--dir RUNNER_HOME/cache:tag=runner-cache`, and waits for its address and
  ssh. The share has no name on purpose: Tart (`Run.swift`) shares an
  unnamed directory that is alone on its tag as the directory itself, and
  makes a named one a subdirectory of the mount, `runner-cache/pnpm-store`.
- **Mount** mounts that tag at `/opt/runner-cache` in the machine and checks
  that `pnpm-store` and `cocoapods` are there and writable. A failure is
  recorded in `slot<i>.last` with the machine's own error line, which names
  what the mount holds instead; on success the slot writes `slot<i>.ready`.
- **Job** sends the configuration over ssh's stdin, never in an argument,
  and runs `run.sh --jitconfig`, which takes one job and exits.
- **Cleanup** stops and deletes the machine, on success, failure, a timeout
  or a signal.

The slot reopens its log at every iteration, so newsyslog can rotate it.

**Address leases.** Every clone has a new MAC address, and the Mac's NAT
(Internet Sharing's DHCP server) leases each one an address for a day, from
about 253 of them. A day of short jobs, or a slot failing fast in a loop, can
use them up, and the slot then fails with `did not boot: no IP address`. The
setup does not change this host setting; Tart's FAQ recommends a shorter
lease, which you set once on the Mac:
`sudo defaults write /Library/Preferences/SystemConfiguration/com.apple.InternetSharing.default.plist bootpd -dict DHCPLeaseTimeSecs -int 600`.

## Status and removal

`setup-macos-runner <host> --status` prints each slot (its
virtual machine's CPUs and memory, loaded or not, the machine it runs, why it waits, its last job, its latest
registration), the image, the shared cache against its caps, and the free
space. It changes nothing and needs no `gh`.

`setup-macos-runner <host> <URL> --remove` unloads the agents, deletes the
slot machines, the runner images and Tart's pull cache, unregisters every
runner named `<RUNNER_NAME>-slot*` through the App, removes the log rotation
and `RUNNER_HOME`. Tart itself stays installed, and so does the App's key in
the keychain; `security delete-generic-password -s macos-runner-github-app`
removes the key.

## Disk: every byte has an owner

| Where bytes pile up | Bound and cleaner |
|---|---|
| A job's builds, DerivedData, `node_modules`, simulators | They live only in the job's machine and go when it is deleted. |
| Machines a crash, `kill -9` or a reboot left | The slot's Recover deletes its own; the cleaner deletes any stopped `slot*` machine no live slot owns. |
| Images (about 60 to 100 GB each) | The cleaner keeps the current and the most recently used other one. |
| Tart's pull cache | Pruned to 150 GB by the cleaner; emptied by `--remove`. |
| The shared cache | `RUNNER_PNPM_STORE_CAP_GB` and `RUNNER_COCOAPODS_CAP_GB`: a directory over its cap is emptied, only while no slot holds a machine or a claim, behind a `cache-cleaning` marker the slots wait on. A slot holds its claim while it waits in its machine for a job, so one is nearly always busy: the cleaner then leaves the marker up, each slot waits at it once its job ends instead of taking another, and a slot measures the caches at its Gate, between jobs and unclaimed, and runs the cleaner when one is over, so the run that finds the slots idle empties it. The drain costs the waiting slot's capacity until the busy slot's job ends: a queued job waits for that one, at most, and a marker no cleaner has written for an hour no longer holds a slot. One cleaner runs at a time (`state/disk-clean.lock`, holding its process id; a lock whose process is gone is taken over, by one cleaner only when two try at once). A cache can always be rebuilt. |
| A killed image build | Its directory under `RUNNER_HOME/build/` is removed after a day. |
| Homebrew's cache, logs | `brew cleanup` when Homebrew is installed; newsyslog rotates the logs. |
| APFS local snapshots | Thinned, or a deleted machine would not free its space. |

**The cache trade-off.** One job can write into what the next job reads, so
a job from one repository could poison a package for another. That is
accepted only because the runner group admits the organisation's own private
repositories and nothing else. virtiofs shows the host's owners inside the
machine, whose `admin` user is not the host's, so the cache directories are
made writable by everyone; a job that cannot write to them fails at once,
naming the fix (`chmod -R a+rwX` on the cache directory).

## First run on hardware

Nothing in this mode has run on a real Mac yet; the tests run every script
against fakes. Check on the first run:

- that the image builds from the vanilla base (the disk grows to 120 GB with
  the recovery partition deleted), and that Homebrew's package installs
  non-interactively;
- that `/opt/runner-cache` in the machine holds `pnpm-store` and `cocoapods`
  themselves, not a `runner-cache` directory around them, and that a job can
  write to both (the Mount phase fails naming what it found otherwise);
- that the runners appear on the Runners page while a job runs, and leave it
  after;
- `tart run --net-softnet`, which would keep the machines off the Mac's local
  network; the slots do not pass it yet.

## Opting a repository in

Select the repository in the runner group, then set its variable
`WORKFLOWS_MACOS_RUNNER` to the label (`RUNNER_LABELS`), which the caller
passes as `macos-runner` ([`runners.md`](runners.md), "A self-hosted Mac").
In the guide's callers only `ci.yml`'s E2E job reads it, so the build and
release callers stay on the hosted default, as above. The consumer's
`.github/actionlint.yaml` needs the label under `self-hosted-runner.labels`,
or `check.yml` flags it as unknown.
