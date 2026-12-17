#!/usr/bin/env bash
# Generated from packages/app-tooling/versions.json by scripts/self/render-versions.mjs - do not edit.
# Change a version in versions.json, then run: node scripts/self/render-versions.mjs --write
# shellcheck shell=bash
export MAESTRO_VERSION="2.12.0"
# SHA-256 of that release's maestro.zip (github.com/mobile-dev-inc/maestro,
# tag cli-<MAESTRO_VERSION>): scripts/ci/maestro-install.sh refuses any other bytes. The
# same value the consumer template's laptop installer checks.
export MAESTRO_SHA256="a6044a84542f522f434c5dc3d609e60c7446d423f3ed1b2ae513f5c48663ec5e"
# The platform versions (versions.json `platforms`): the system image of the CI
# emulator and of the one machine setup creates, then what every app is built
# with and runs on.
export ANDROID_API_LEVEL="37.0"
export ANDROID_COMPILE_SDK="37"
export ANDROID_TARGET_SDK="37"
export ANDROID_COMPILE_SDK_PLATFORM="37.0"
export ANDROID_BUILD_TOOLS="37.0.0"
export IOS_RUNNER="xcode-27"
export IOS_XCODE_VERSION="27.2"
export IOS_SDK_VERSION="27.2"
export IOS_DEPLOYMENT_TARGET="27.0"
export ACTIONLINT_VERSION="1.7.12"
export SHELLCHECK_VERSION="0.11.0"
export YQ_VERSION="4.54.3"
export TYPOS_VERSION="1.52.2"
export LEFTHOOK_VERSION="2.2.4"
export ZIZMOR_VERSION="1.33.1"
export GITLEAKS_VERSION="8.30.1"
# bundletool derives the universal APK from the .aab in the android build lane;
# no runner image ships it, so scripts/ci/bundletool-install.sh downloads this
# exact release.
export BUNDLETOOL_VERSION="1.18.3"
# eoas, the publish CLI of the self-hosted OTA server (xprem, once expo-open-ota):
# the default of every ota-cli-version input, which scripts/ota/publish.sh runs as
# `npx eoas@<version> publish`. Pinned by the version npm's `latest` dist-tag names,
# never by the highest number: npm also holds a stray 3.3.3 with no GitHub release,
# no image tag and no dist-tag, which a semver-max bumper would offer. The CLI and
# the server are released together under one tag (mercuretechnologies/xprem v<version>).
export OTA_CLI_VERSION="3.2.8"
# Machine setup (scripts/setup/*.sh): the pins that take a blank Mac or Linux
# box to one that builds and tests an app. The compile SDK and build-tools are
# the platform versions above; the NDK React Native builds with is not here, on
# purpose: scripts/setup/android.sh reads it from the app's
# node_modules/react-native/gradle/libs.versions.toml, so a React Native upgrade
# moves it instead of drifting from a copy here.
#
# Android command-line tools (the `android` CLI, avdmanager). Build number and
# SHA-1 come from https://dl.google.com/android/repository/repository2-3.xml
# (remotePackage "cmdline-tools;latest"); Google publishes SHA-1 only.
export ANDROID_CMDLINE_TOOLS_BUILD="16111833"
export ANDROID_CMDLINE_TOOLS_SHA1_DARWIN_ARM64="ad03dc49bfacfd52c110b14104ea548b8a07e830"
export ANDROID_CMDLINE_TOOLS_SHA1_DARWIN_X86_64="112cf9618794a997ff273537d55bee02c22abffe"
export ANDROID_CMDLINE_TOOLS_SHA1_LINUX="e025545c62a8e64c7559119566a569fb1dec5f60"
# Packages the Android Gradle Plugin (9.2.1, from React Native 0.88.1's
# packages/gradle-plugin/gradle/libs.versions.toml) falls back to for library
# modules that do not pin their own: NDK 28.2.13676358 and build-tools 36.0.0 are
# AGP 9.2's defaults (developer.android.com/build/releases/agp-9-2-0-release-notes,
# Compatibility table); cmake 3.22.1 is unchanged. Not React Native's own
# ndkVersion 27.1.12297006 and buildTools 37.0.0, which setup reads from its
# catalogue. Gradle would
# fetch them mid-build, and a dropped connection there fails the whole build
# ten minutes in, so they are installed up front, with retries.
export ANDROID_AGP_DEFAULT_PACKAGES="ndk/28.2.13676358 build-tools/36.0.0 cmake/3.22.1"
# The emulator a laptop's local E2E suite runs on, which setup creates on
# ANDROID_API_LEVEL, CI's system image. default (not playstore) boots
# faster and needs no account.
export SETUP_ANDROID_AVD_NAME="Pixel_10_API_37"
export SETUP_ANDROID_AVD_DEVICE="pixel_10"
# CocoaPods, installed into mise's Ruby (never the system Ruby).
export COCOAPODS_VERSION="1.17.0"
# The simulator `scripts/setup/ios.sh --boot` creates if none exists.
export IOS_SIMULATOR_DEVICE_TYPE_PREFIX="com.apple.CoreSimulator.SimDeviceType.iPhone-"
# The GitHub Actions runner scripts/runner/host-setup.sh installs on a self-hosted Mac.
# Watched by check-dependency-age through `release`, as are the Tart, Packer plugin and
# Homebrew pins below: host.sh never replaces a registered runner older than this pin,
# and GitHub refuses a runner that falls too far behind. Its SHA-256 moves with it.
export ACTIONS_RUNNER_VERSION="2.338.2"
# SHA-256 of the osx-arm64 runner tarball of that release, from the osx-arm64
# block of the release notes (github.com/actions/runner, tag v2.338.2).
export ACTIONS_RUNNER_SHA256="25a065af409ffa317ab4d5a3b614dd15fc9c40f2172bc1b35a1b1258e919a388"
# SHA-256 of the linux-x64 runner tarball of that release, from the linux-x64
# block of the release notes (github.com/actions/runner, tag v2.338.2).
export ACTIONS_RUNNER_SHA256_LINUX_X64="baebf204307bac6193480852732f0aba2ae97b6c5597c244f4d5558390147c40"
# SHA-256 of the linux-arm64 runner tarball of that release, from the linux-arm64
# block of the release notes (github.com/actions/runner, tag v2.338.2).
export ACTIONS_RUNNER_SHA256_LINUX_ARM64="670adb2f268fe21dcbb58b3db0e0aa9d5b3bddfe2c651481336e561ff86de945"
# The node, pnpm and Ruby the runner's toolchain installs, which
# scripts/runner/host-setup.sh writes into its .mise.toml: the pins of this
# repository's own .mise.toml, here so the runner payload needs no .mise.toml.
export RUNNER_NODE_VERSION="26"
export RUNNER_PNPM_VERSION="12"
export RUNNER_RUBY_VERSION="3.3"
# The tart mode of the self-hosted macOS runner (scripts/runner/adapters/tart.sh): the pins below.
export TART_VERSION="2.42.0"
# SHA-256 of that release's tart.tar.gz (github.com/cirruslabs/tart, tag 2.42.0),
# the digest GitHub lists for the asset.
export TART_SHA256="a95dda214b5f676298430d665a8174992e6b300dd20c653385b60481ae819ddf"
# The plain macOS image the runner image is built from, pulled by the digest
# below alone: Tart accepts name@sha256:... or name:tag, never both.
export RUNNER_BASE_IMAGE="ghcr.io/cirruslabs/macos-tahoe-vanilla"
# ghcr.io's Docker-Content-Digest for RUNNER_BASE_MACOS_VERSION's tag (a HEAD request
# on /v2/cirruslabs/macos-tahoe-vanilla/manifests/26.6.2 with a pull token from
# https://ghcr.io/token?scope=repository:cirruslabs/macos-tahoe-vanilla:pull).
export RUNNER_BASE_IMAGE_SHA256="eeec54bfe1f076e27786c5d92b89187a05b1d109b5071eb2dcdf02d596e34640"
# The tag that digest was read from, kept here because the image reference cannot carry it.
# No age check watches it: the vanilla images are tags on ghcr.io, with no GitHub
# release to date them (cirruslabs/macos-image-templates releases name Xcode versions).
# Move it, and the digest above, when Apple ships a macOS point release, by hand.
export RUNNER_BASE_MACOS_VERSION="26.6.2"
# The Packer the tart mode installs through mise: the mise entry's version.
export PACKER_VERSION="1.16.3"
# The Packer plugin for Tart (github.com/cirruslabs/packer-plugin-tart), installed before each build.
export PACKER_TART_PLUGIN_VERSION="1.21.0"
# The Homebrew the runner image installs, from the release's Homebrew.pkg (github.com/Homebrew/brew).
export HOMEBREW_VERSION="7.0.20"
# SHA-256 of that release's Homebrew.pkg, the digest GitHub lists for the asset.
export HOMEBREW_PKG_SHA256="2da4a1ab742b699ae0fc7e4861736dce835cf119702965c67281bd114f31cf53"
