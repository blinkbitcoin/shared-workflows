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
  `Xcode_<version>.xip`. Nothing here signs in with an Apple ID. It is needed
  only when the image is built.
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
RUNNER_XCODE_XIP=/path/to/Xcode_26.1.xip \
  pnpm exec setup-macos-runner <host> https://github.com/<organisation> \
  --mode tart --runners 2 --labels macos-26-tart --group ios-e2e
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
`REMOTE_SETUP_WAIT_SECONDS` (default 60), until every slot's agent is loaded
and its latest registration (`slot<i>.last-register`, below) succeeded, after
which its runner waits for a job. A registration that failed during this
setup, from a wrong App identifier, installation identifier or key, fails the
run at once with exit 1 and the slot's error line, the one its log holds. One
that failed before the setup is waited out, since the setup may have fixed
it; if no new registration replaces it in time, or a slot never loads or never
registers (its waiting reason is shown), the run exits 1 too. When `gh` is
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
   `scripts/runner/tart/github-app.sh` signs the App's token request from the
   keychain through a pipe.
3. **The Xcode archive**, when no image is built yet.

Then `adapter_setup` installs the pinned Tart (its checksum checked), makes
`RUNNER_HOME` and its key, writes `runner.env`, installs node and Packer
through mise, copies the scripts the agents run into `RUNNER_HOME/scripts/`,
builds the image if `runner.env` names none that exists, installs the log
rotation, and loads one LaunchAgent per slot and the hourly cleaner. A second
run on a ready Mac prints only `ok` lines. A changed script reloads the agents,
which cancels a running job; a changed setting does not, because each slot
reads `runner.env` again before every job.

### What lives where

| Path | What |
|---|---|
| `RUNNER_HOME/runner.env` | `KEY=value` lines every slot reads before each job: the URL, name prefix, labels, group, count, image, App identifiers, the free-space gate, the cache caps and the machine size |
| `RUNNER_HOME/.mise.toml` | node and Packer, the agents' tools |
| `RUNNER_HOME/scripts/` | the copies of `slot.sh`, `disk-clean.sh`, `github-app.sh` and their libraries that launchd runs |
| `RUNNER_HOME/cache/` | the shared cache: `pnpm-store/` and `cocoapods/`, mounted into every machine at `/opt/runner-cache` |
| `RUNNER_HOME/state/` | per slot: the machine it holds (`slot<i>`), why it waits (`slot<i>.waiting`), its last job (`slot<i>.last`), its latest registration (`slot<i>.last-register`: `ok <time>` or `failed <time> <message>`, the time in UTC, never the configuration) |
| `RUNNER_HOME/ssh/id_ed25519` | the key the image trusts; the slots log in to each machine with it |
| `~/Library/Logs/macos-runner/` | `slot<i>.log`, `disk-clean.log`, and launchd's own `slot<i>.launchd.log` |
| `/etc/newsyslog.d/macos-runner-tart.conf` | rotation of the slot and cleaner logs |

## The image

`scripts/runner/tart/image-build.sh` runs Packer on
`scripts/runner/tart/runner.pkr.hcl`, which starts from Cirrus Labs' plain
macOS image, `RUNNER_BASE_IMAGE`, pulled by its digest alone
(`RUNNER_BASE_IMAGE_SHA256`; Tart accepts `name@sha256:...` or `name:tag`,
never both, so the tag it was read from is kept beside it as
`RUNNER_BASE_MACOS_VERSION`). Inside the build,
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
`runner.env` and run the setup again with `RUNNER_XCODE_XIP`. Running jobs
finish on the old image; the next job clones the new one. The hourly cleaner
then keeps the current image and the most recently used other one, and
deletes the rest.

## How a slot runs a job

`scripts/runner/tart/slot.sh <i>` loops, each iteration in named phases:

- **Recover** deletes any machine of its own a crash left.
- **Gate** waits while the cleaner empties the shared cache, then checks the
  free space. Below `RUNNER_MIN_FREE_GB` it runs the cleaner, and if the
  space is still short it takes no job: it prints an `::error::` line, records
  `low disk` as its waiting reason and tries again after
  `RUNNER_RETRY_SECONDS`. No runner is registered meanwhile.
- **Register** mints a just-in-time configuration for the runner
  `<RUNNER_NAME>-slot<i>-<time>-<process>-<iteration>`, and records the
  outcome in `slot<i>.last-register`: `ok <time>`, or `failed <time>` and the
  last line `github-app.sh` printed on stderr.
- **Clone** writes the slot's state file first, then clones and sizes the
  machine, so a crash mid-clone still leaves its name for the next Recover.
- **Boot** starts it with the shared cache as a virtiofs share and waits for
  its address and ssh.
- **Job** sends the configuration over ssh's stdin, never in an argument.
  The machine mounts the cache, checks that it can write to it, and runs
  `run.sh --jitconfig`, which takes one job and exits.
- **Cleanup** stops and deletes the machine, on success, failure, a timeout
  or a signal.

The slot reopens its log at every iteration, so newsyslog can rotate it.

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
| The shared cache | `RUNNER_PNPM_STORE_CAP_GB` and `RUNNER_COCOAPODS_CAP_GB`: a directory over its cap is emptied, only while no slot holds a machine, behind a `cache-cleaning` marker the slots wait on. A cache can always be rebuilt. |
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
- that a job can write to `/opt/runner-cache` in the machine;
- that the runners appear on the Runners page while a job runs, and leave it
  after;
- `tart run --net-softnet`, which would keep the machines off the Mac's local
  network; the slots do not pass it yet.

## Opting a repository in

Select the repository in the runner group, then set its variable
`E2E_MACOS_RUNNER` to the label (`RUNNER_LABELS`). The consumer's
`.github/actionlint.yaml` needs the label under `self-hosted-runner.labels`,
or `check.yml` flags it as unknown.
