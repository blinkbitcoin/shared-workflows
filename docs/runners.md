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
cut cost or get GPU-backed Android emulation. Two things change on
self-hosted:

- `free-disk` and `enable-kvm` (`scripts/ci/free-disk.sh`,
  `scripts/ci/enable-kvm.sh`) both **skip themselves with a log line** unless
  `GITHUB_ACTIONS=true` *and* `RUNNER_OS=Linux` — true on any Linux
  self-hosted runner too, so they still run there. Set
  `WORKFLOWS_FORCE_RUNNER_SCRIPTS=1` to force them on a runner that reports
  differently (rare) or when testing locally in an actions-like container.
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
- **Cleanup.** A hosted runner is thrown away after each job; this one is not.
  The jobs leave simulators, derived data, the CocoaPods and Gradle caches,
  and the mise and pnpm stores behind. Run the runner as a service, and add a
  nightly job outside the workflows that erases the simulators
  (`xcrun simctl shutdown all && xcrun simctl erase all`), deletes
  `~/Library/Developer/Xcode/DerivedData`, and prunes the caches over a size
  you choose. A job that runs out of disk fails in the middle of a build, not
  with a clear message.

## KVM (Android emulator, Linux)

`enable-kvm.sh` installs a udev rule so the `/dev/kvm` node is group-writable
before `ReactiveCircus/android-emulator-runner` starts — without it the
emulator falls back to software rendering and both the AVD "bake" step and the
suite itself get much slower and less reliable. GitHub-hosted `ubuntu-latest`
runners already have KVM available at the hardware level; this script only
adjusts permissions, it doesn't nest virtualization. If you point `android` at
a self-hosted runner, KVM must already exist on the host (nested
virtualization inside most cloud VMs does not expose `/dev/kvm`) or the step
fails loudly rather than silently degrading.

## Disk space (Linux)

`free-disk.sh` removes `/usr/share/dotnet`, `/opt/ghc`, `/usr/local/.ghcup`,
all but the newest Android NDK version under
`/usr/local/lib/android/sdk/ndk`, and prunes dangling Docker images — all of
it pre-installed tooling the Android jobs never use. It runs first in two jobs:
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
