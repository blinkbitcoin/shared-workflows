#!/usr/bin/env bash
# The Android SDK, every package the build needs, and an emulator, from
# nothing. Idempotent: an installed package or an existing emulator is left
# alone. Needs toolchain.sh first (java for sdkmanager, and node_modules for
# React Native's SDK pins). Run from the app's root.
#
#   bash node_modules/@blinkbitcoin/app-tooling/setup/android.sh [--yes] [--boot]
#   ANDROID_HOME=<directory> bash .../setup/android.sh --sdk-only [--no-emulator] [--yes]
#
#   --yes       accept the Android SDK licences without asking (CI)
#   --boot      also start the emulator and wait until it has booted
#   --sdk-only  only the SDK a self-hosted runner's jobs build on: the
#               command-line tools at the pin, platform-tools and the emulator
#               package, into ANDROID_HOME, with no app: no React Native
#               catalogue, no mise, no .env.local and no virtual device. Java 17
#               or later must be on PATH (the runner setup installs it); the
#               jobs add the rest of the SDK they ask for.
#   --no-emulator with --sdk-only, leave the emulator package out: a runner
#               that runs no Android E2E (Google ships no Linux emulator for
#               aarch64) still builds with the command-line tools and
#               platform-tools
set -euo pipefail
# shellcheck source=scripts/setup/lib.sh
. "$(dirname "$0")/lib.sh"
sdk_only=0
no_emulator=0
common_args=()
for arg in "$@"; do
  case "$arg" in
    --sdk-only) sdk_only=1 ;;
    --no-emulator) no_emulator=1 ;;
    *) common_args+=("$arg") ;;
  esac
done
parse_common_args "${common_args[@]+"${common_args[@]}"}"
[ "$no_emulator" = 0 ] || [ "$sdk_only" = 1 ] ||
  die "--no-emulator goes only with --sdk-only: a full setup makes an emulator"

case "$(os)" in
  darwin) default_sdk="$HOME/Library/Android/sdk" ;;
  linux) default_sdk="$HOME/Android/Sdk" ;;
  *) die "unsupported OS $(os): Android setup runs on macOS or Linux" ;;
esac
if [ "$sdk_only" = 1 ]; then
  [ "$SETUP_BOOT" = 0 ] || die "--sdk-only and --boot do not go together: --sdk-only makes no emulator to boot"
  case "${ANDROID_HOME:-}" in
    /*) SDK="${ANDROID_HOME%/}" ;;
    '') die "--sdk-only installs into ANDROID_HOME, which is not set; name the SDK directory, such as ANDROID_HOME=$default_sdk" ;;
    *) die "ANDROID_HOME must be an absolute path for --sdk-only (got $ANDROID_HOME)" ;;
  esac
  # The command-line tools are Java programs, and the current ones need 17.
  have java || die "java is not on PATH; the Android command-line tools need Java 17 or later (on Ubuntu: sudo apt-get install openjdk-17-jdk-headless)"
  java_version="$(java -version 2>&1 | sed -n 's/.*version "\([0-9]*\).*/\1/p' | sed -n 1p)"
  [ -n "$java_version" ] && [ "$java_version" -ge 17 ] ||
    die "java is ${java_version:-of an unknown version}; the Android command-line tools need Java 17 or later (on Ubuntu: sudo apt-get install openjdk-17-jdk-headless)"
else
  # Taken before mise's environment is loaded: that brings in the ANDROID_HOME
  # recorded in .env.local, which would otherwise silently override an explicit
  # one (a CI runner's preinstalled SDK, or a fresh directory to install into).
  explicit_sdk="${ANDROID_HOME:-}"
  use_mise_env
  # An explicit ANDROID_HOME, else the one recorded in .env.local, else the default.
  SDK="${explicit_sdk:-${ANDROID_HOME:-$default_sdk}}"
fi
export ANDROID_HOME="$SDK" ANDROID_SDK_ROOT="$SDK"
# `android sdk` is the command-line tools' replacement for the deprecated
# sdkmanager (tools 23+), and the only one of the two that takes --no-metrics:
# usage metrics are otherwise on by default.
ANDROID_CLI="$SDK/cmdline-tools/latest/bin/android"
AVDMANAGER="$SDK/cmdline-tools/latest/bin/avdmanager"

# React Native's own pins, read rather than copied (see scripts/lib/versions.sh).
# --sdk-only has no app to read them from, and installs none of them.
if [ "$sdk_only" = 0 ]; then
  CATALOG="$SETUP_ROOT/node_modules/react-native/gradle/libs.versions.toml"
  [ -f "$CATALOG" ] || die "$CATALOG is missing. Run: bash $SETUP_SCRIPTS/toolchain.sh (or pnpm install)"
  pin() { sed -n "s/^$1 *= *\"\(.*\)\"/\1/p" "$CATALOG" | sed -n 1p; }
  REACT_NATIVE_COMPILE_SDK="$(pin compileSdk)"
  REACT_NATIVE_BUILD_TOOLS="$(pin buildTools)"
  REACT_NATIVE_NDK="$(pin ndkVersion)"
  [ -n "$REACT_NATIVE_COMPILE_SDK" ] && [ -n "$REACT_NATIVE_BUILD_TOOLS" ] && [ -n "$REACT_NATIVE_NDK" ] ||
    die "could not read compileSdk/buildTools/ndkVersion from $CATALOG"
fi

case "$(uname -m)" in
  arm64 | aarch64) ABI=arm64-v8a ;;
  *) ABI=x86_64 ;;
esac
# Package names are SDK paths ("build-tools/36.0.0"); avdmanager still wants
# the old semicolon form for the image, so both spellings are kept.
SYSTEM_IMAGE="system-images/android-${ANDROID_API_LEVEL}/default/${ABI}"
SYSTEM_IMAGE_ID="${SYSTEM_IMAGE//\//;}"

step "Android SDK in $SDK"
mkdir -p "$SDK"

# The SDK's own copy of the command-line tools, never Homebrew's
# `android-commandlinetools`: that one resolves the SDK root from its own
# install location, so avdmanager fails with "Package path is not valid"
# against an SDK anywhere else.
if [ -x "$ANDROID_CLI" ]; then
  ok "command-line tools ($ANDROID_CLI)"
else
  case "$(os)/$(uname -m)" in
    darwin/arm64) platform=mac_arm64 sha="$ANDROID_CMDLINE_TOOLS_SHA1_DARWIN_ARM64" ;;
    darwin/*) platform=mac_x86_64 sha="$ANDROID_CMDLINE_TOOLS_SHA1_DARWIN_X86_64" ;;
    *) platform=linux sha="$ANDROID_CMDLINE_TOOLS_SHA1_LINUX" ;;
  esac
  zip="commandlinetools-${platform}-${ANDROID_CMDLINE_TOOLS_BUILD}_latest.zip"
  work="$(mktemp -d)"
  info "downloading $zip"
  retry 3 curl -fsSL -o "$work/tools.zip" "https://dl.google.com/android/repository/$zip"
  sha_ok 1 "$sha" "$work/tools.zip" || die "refusing an unverified $zip"
  unzip -q "$work/tools.zip" -d "$work"
  mkdir -p "$SDK/cmdline-tools"
  rm -rf "$SDK/cmdline-tools/latest"
  mv "$work/cmdline-tools" "$SDK/cmdline-tools/latest"
  rm -rf "$work"
  ok "command-line tools ${ANDROID_CMDLINE_TOOLS_BUILD}"
fi

# One package per call, each retried: a reset connection then costs one
# package, not the whole list, and the log names the one that failed.
installed() { [ -f "$SDK/$1/source.properties" ]; }
read -ra agp_defaults <<<"$ANDROID_AGP_DEFAULT_PACKAGES"
# React Native's own SDK, then what every app compiles against and targets
# (versions.json platforms.android: an Expo app through the build-properties
# preset, a bare one in android/build.gradle), each once when they are the same.
# --sdk-only: platform-tools, whose install also accepts the SDK's licence (in
# $SDK/licenses), which the jobs' sdkmanager and Gradle then find; and the
# emulator, which every runner's first Android E2E job would otherwise download
# into the one shared SDK at the same moment, unless --no-emulator.
if [ "$sdk_only" = 1 ]; then
  wanted=(platform-tools)
  [ "$no_emulator" = 1 ] || wanted+=(emulator)
else
  wanted=(
    platform-tools
    emulator
    "platforms/android-${REACT_NATIVE_COMPILE_SDK}"
    "build-tools/${REACT_NATIVE_BUILD_TOOLS}"
    "platforms/android-${ANDROID_COMPILE_SDK_PLATFORM}"
    "build-tools/${ANDROID_BUILD_TOOLS}"
    "ndk/${REACT_NATIVE_NDK}"
    "${agp_defaults[@]}"
    "$SYSTEM_IMAGE"
  )
fi
packages=()
for package in "${wanted[@]}"; do
  case " ${packages[*]-} " in *" $package "*) ;; *) packages+=("$package") ;; esac
done
missing=()
for package in "${packages[@]}"; do
  installed "$package" || missing+=("$package")
done

# The command-line tools accept a package's licence silently as they install
# it (and write it to $SDK/licenses, where Gradle looks). So the install *is*
# the acceptance, and the question comes before the first one, not after.
if [ "${#missing[@]}" -gt 0 ] && [ ! -f "$SDK/licenses/android-sdk-license" ]; then
  consent "Install ${#missing[@]} Android SDK packages, accepting their licences (https://developer.android.com/studio/terms)"
fi

for package in "${packages[@]}"; do
  if installed "$package"; then
    ok "$package"
  else
    info "installing $package"
    retry 3 "$ANDROID_CLI" --no-metrics sdk install --sdk="$SDK" "$package" </dev/null >/dev/null
    installed "$package" || die "$package did not install (no source.properties)"
    ok "$package"
  fi
done

if [ "$sdk_only" = 1 ]; then
  if [ "$no_emulator" = 1 ]; then
    printf '\nThe Android SDK a runner builds on is in %s: the command-line tools and platform-tools.\n' "$SDK"
  else
    printf '\nThe Android SDK a runner builds on is in %s: the command-line tools, platform-tools and the emulator.\n' "$SDK"
  fi
  exit 0
fi

step "emulator $SETUP_ANDROID_AVD_NAME"
# Output is captured before it is searched, and avdmanager's answer comes from a
# here-string, never a pipe. Under pipefail a pipe's writer that outlives its
# reader dies of SIGPIPE: `grep -q` stops reading at the first match, so a long
# AVD list made an existing AVD look missing, and an avdmanager that exits
# without reading its prompt answer killed the whole script with status 141.
avds="$("$SDK/emulator/emulator" -list-avds 2>/dev/null || true)"
if grep -qx "$SETUP_ANDROID_AVD_NAME" <<<"$avds"; then
  # An AVD made on an earlier pin keeps its old system image, so a machine set
  # up before a bump would test on an older Android than CI. Its config.ini
  # names the image; one on any other image is deleted, with its data, once
  # the developer agrees, and created again. The config is read where the
  # emulator looks for AVDs: ANDROID_AVD_HOME, else ANDROID_USER_HOME/avd, else
  # ANDROID_EMULATOR_HOME/avd, else ~/.android/avd. An AVD whose config cannot
  # be read there is never deleted: its image is unknown, and it is the
  # developer's emulator with its data.
  if [ -n "${ANDROID_AVD_HOME:-}" ]; then
    avd_home="$ANDROID_AVD_HOME"
  elif [ -n "${ANDROID_USER_HOME:-}" ]; then
    avd_home="$ANDROID_USER_HOME/avd"
  elif [ -n "${ANDROID_EMULATOR_HOME:-}" ]; then
    avd_home="$ANDROID_EMULATOR_HOME/avd"
  else
    avd_home="$HOME/.android/avd"
  fi
  avd_config="$avd_home/$SETUP_ANDROID_AVD_NAME.avd/config.ini"
  avd_image=""
  if [ -r "$avd_config" ]; then
    avd_image="$(sed -n '/^image\.sysdir\.1[[:space:]]*=/{s/^[^=]*=[[:space:]]*//;s/[[:space:]]*$//;p;q;}' "$avd_config" || true)"
  fi
  avd_recreate=0
  if [ "${avd_image%/}" = "$SYSTEM_IMAGE" ]; then
    ok "$SETUP_ANDROID_AVD_NAME exists"
  elif [ -z "$avd_image" ]; then
    warn "$SETUP_ANDROID_AVD_NAME exists, but $avd_config cannot be read, so its system image is unknown; it is left alone." \
      "If it is not on $SYSTEM_IMAGE, delete it (\"$AVDMANAGER\" delete avd --name $SETUP_ANDROID_AVD_NAME) and run this again;" \
      "if it lives somewhere else, set ANDROID_AVD_HOME to the directory that holds $SETUP_ANDROID_AVD_NAME.avd."
  else
    info "$SETUP_ANDROID_AVD_NAME is on $avd_image, not the pinned $SYSTEM_IMAGE; recreating it"
    consent "Delete the emulator $SETUP_ANDROID_AVD_NAME, with its data, and create it again on $SYSTEM_IMAGE"
    "$AVDMANAGER" delete avd --name "$SETUP_ANDROID_AVD_NAME" >/dev/null
    avd_recreate=1
  fi
else
  avd_recreate=1
fi
if [ "$avd_recreate" = 1 ]; then
  "$AVDMANAGER" create avd --name "$SETUP_ANDROID_AVD_NAME" \
    --package "$SYSTEM_IMAGE_ID" -d "$SETUP_ANDROID_AVD_DEVICE" >/dev/null <<<no
  ok "created $SETUP_ANDROID_AVD_NAME ($SETUP_ANDROID_AVD_DEVICE, API $ANDROID_API_LEVEL, $ABI)"
fi

step "environment"
# .mise.toml loads .env.local and derives PATH from ANDROID_HOME, so adb,
# emulator and sdkmanager are on PATH in every mise-activated shell.
set_env_local ANDROID_HOME "$SDK"
ok "ANDROID_HOME=$SDK recorded in .env.local"

if [ "$SETUP_BOOT" = 1 ]; then
  step "boot $SETUP_ANDROID_AVD_NAME"
  ADB="$SDK/platform-tools/adb"
  devices="$("$ADB" devices)"
  if grep -q '^emulator-.*device$' <<<"$devices"; then
    ok "an emulator is already running"
  else
    flags=(-avd "$SETUP_ANDROID_AVD_NAME" -no-snapshot-save -no-boot-anim -netdelay none -netspeed full)
    # A CI runner has no display.
    [ -n "${CI:-}" ] && flags+=(-no-window -no-audio -gpu swiftshader_indirect)
    log="${TMPDIR:-/tmp}/emulator-$SETUP_ANDROID_AVD_NAME.log"
    nohup "$SDK/emulator/emulator" "${flags[@]}" >"$log" 2>&1 &
    info "started (log: $log), waiting for boot"
    "$ADB" wait-for-device
    for _ in $(seq 1 "${SETUP_BOOT_TIMEOUT:-180}"); do
      [ "$("$ADB" shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = 1 ] && break
      sleep 1
    done
    [ "$("$ADB" shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = 1 ] ||
      die "emulator did not finish booting; see $log"
    ok "booted"
  fi
  # Maestro's own advice: animations make taps land on moving targets.
  for setting in window_animation_scale transition_animation_scale animator_duration_scale; do
    "$ADB" shell settings put global "$setting" 0
  done
  ok "animations off"
fi

cat <<EOF

Android is ready. A mise-activated shell has adb and the emulator on PATH; elsewhere:
  export ANDROID_HOME=$SDK PATH="$SDK/platform-tools:$SDK/emulator:\$PATH"
EOF
