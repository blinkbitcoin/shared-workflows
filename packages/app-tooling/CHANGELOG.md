# Changelog

## [0.20.0](https://github.com/blinkbitcoin/shared-workflows/compare/app-tooling-v0.19.0...app-tooling-v0.20.0) (2027-01-01)


### Features

* **checks:** scan only the new commits for secrets ([#354](https://github.com/blinkbitcoin/shared-workflows/issues/354)) ([2bf79b7](https://github.com/blinkbitcoin/shared-workflows/commit/2bf79b72462757439d96783959b9c66e9780642d))

## [0.19.0](https://github.com/blinkbitcoin/shared-workflows/compare/app-tooling-v0.18.0...app-tooling-v0.19.0) (2026-12-31)


### Features

* **workflows:** start the Jest stories with the code an earlier run compiled ([#350](https://github.com/blinkbitcoin/shared-workflows/issues/350)) ([f4bfa5f](https://github.com/blinkbitcoin/shared-workflows/commit/f4bfa5fbebb49e4af7102a75bbb18ebf118a673d))

## [0.18.0](https://github.com/blinkbitcoin/shared-workflows/compare/app-tooling-v0.17.0...app-tooling-v0.18.0) (2026-12-31)


### Features

* **e2e:** run an app's user stories in Jest, a browser or an emulator ([#343](https://github.com/blinkbitcoin/shared-workflows/issues/343)) ([894583b](https://github.com/blinkbitcoin/shared-workflows/commit/894583b684c1961c99cd5485013189bd29c9060a))

## [0.17.0](https://github.com/blinkbitcoin/shared-workflows/compare/app-tooling-v0.16.1...app-tooling-v0.17.0) (2026-12-30)


### ⚠ BREAKING CHANGES

* **app-tooling:** write the package in TypeScript ([#328](https://github.com/blinkbitcoin/shared-workflows/issues/328))

### Features

* **app-tooling:** write the package in TypeScript ([#328](https://github.com/blinkbitcoin/shared-workflows/issues/328)) ([30d6a82](https://github.com/blinkbitcoin/shared-workflows/commit/30d6a82a745507d154b32682d10c8006cfd1f240))
* **self:** release only code that passed on main, and open an issue when main fails ([#337](https://github.com/blinkbitcoin/shared-workflows/issues/337)) ([2db6420](https://github.com/blinkbitcoin/shared-workflows/commit/2db642095c3cbf8a909b0425d85373bd1a32e2ee))


### Bug Fixes

* **app-tooling:** move biome, oxlint, knip and playwright to their newest eligible releases ([#338](https://github.com/blinkbitcoin/shared-workflows/issues/338)) ([853b986](https://github.com/blinkbitcoin/shared-workflows/commit/853b98668cd73e23cfacdb2b5ea1da832345547a))

## [0.16.1](https://github.com/blinkbitcoin/shared-workflows/compare/app-tooling-v0.16.0...app-tooling-v0.16.1) (2026-12-29)


### Bug Fixes

* **app-tooling:** bump @biomejs/biome from 2.6.10 to 2.6.11 ([#307](https://github.com/blinkbitcoin/shared-workflows/issues/307)) ([9b11182](https://github.com/blinkbitcoin/shared-workflows/commit/9b111820cd7ff607a1e58a35996e219e58b26487))
* **app-tooling:** bump @playwright/test from 1.65.2 to 1.66.0 ([#310](https://github.com/blinkbitcoin/shared-workflows/issues/310)) ([0670445](https://github.com/blinkbitcoin/shared-workflows/commit/0670445fcf0c2ffaf755db12aa4080f9eb02daeb))
* **app-tooling:** bump knip ([#311](https://github.com/blinkbitcoin/shared-workflows/issues/311)) ([1e0b697](https://github.com/blinkbitcoin/shared-workflows/commit/1e0b6976cc9f07b9a58b90e19219fd3c3675daea))
* **app-tooling:** bump lefthook from 2.3.2 to 2.3.3 in /packages/app-tooling/sync/dev-dependencies ([#309](https://github.com/blinkbitcoin/shared-workflows/issues/309)) ([b508d7b](https://github.com/blinkbitcoin/shared-workflows/commit/b508d7b3383be0bbff4dcc05143453f4e3828692))
* **app-tooling:** bump oxlint from 1.96.0 to 1.98.0 in /packages/app-tooling/sync/dev-dependencies ([#308](https://github.com/blinkbitcoin/shared-workflows/issues/308)) ([e797a8d](https://github.com/blinkbitcoin/shared-workflows/commit/e797a8d553dcf0a89019d363bd7dcf2280d9da6c))
* **lib:** let one process alone take a lock, and wait as long as asked for ([#321](https://github.com/blinkbitcoin/shared-workflows/issues/321)) ([0c72289](https://github.com/blinkbitcoin/shared-workflows/commit/0c722899c70933d0304275ddf046f073dff4a3f1))
* **story-contract:** let propose run from the installed package, and correct the docs ([#323](https://github.com/blinkbitcoin/shared-workflows/issues/323)) ([f2a7a91](https://github.com/blinkbitcoin/shared-workflows/commit/f2a7a9108bfafa8a372ff0dd596b4d2ab3aa13fd))
* **tooling:** move to shellcheck 0.12.0, and let no grep -q sit behind a pipe ([#322](https://github.com/blinkbitcoin/shared-workflows/issues/322)) ([2971d35](https://github.com/blinkbitcoin/shared-workflows/commit/2971d357dac5ef816ba0f48153faf7cb597814a7))

## [0.16.0](https://github.com/blinkbitcoin/shared-workflows/compare/app-tooling-v0.15.1...app-tooling-v0.16.0) (2026-12-21)


### Features

* **app-tooling:** require root tooling configs, support metro.config.ts, and add hygiene starters ([#303](https://github.com/blinkbitcoin/shared-workflows/issues/303)) ([9d03433](https://github.com/blinkbitcoin/shared-workflows/commit/9d03433f3290787074317b2c2c72a254fc39e821))


### Bug Fixes

* **app-tooling:** test the paths no test ran, so the coverage gate stops failing at random ([#296](https://github.com/blinkbitcoin/shared-workflows/issues/296)) ([4d9c55c](https://github.com/blinkbitcoin/shared-workflows/commit/4d9c55c7db4fa5ab7f244ae2267d1dd85eca7706))
* **lib:** keep a script's failure when bash 3.2 runs its EXIT trap ([#301](https://github.com/blinkbitcoin/shared-workflows/issues/301)) ([2100e72](https://github.com/blinkbitcoin/shared-workflows/commit/2100e721865805b2fad627a28e8161f0ac2af615))

## [0.15.1](https://github.com/blinkbitcoin/shared-workflows/compare/app-tooling-v0.15.0...app-tooling-v0.15.1) (2026-12-19)


### Bug Fixes

* **lib:** never pipe into head, so a large input cannot fail a script ([#290](https://github.com/blinkbitcoin/shared-workflows/issues/290)) ([42d76b0](https://github.com/blinkbitcoin/shared-workflows/commit/42d76b0914ab62383bd0ab935bd84c8c69400d59))

## [0.15.0](https://github.com/blinkbitcoin/shared-workflows/compare/app-tooling-v0.14.1...app-tooling-v0.15.0) (2026-12-19)


### Features

* add @blinkbitcoin/story-contract and @blinkbitcoin/shard-runner ([#282](https://github.com/blinkbitcoin/shared-workflows/issues/282)) ([a40d53d](https://github.com/blinkbitcoin/shared-workflows/commit/a40d53d2df0916bcd7b4cf886017fc0f05c4bf63))
* **app-tooling:** self-hosted Linux runners in host mode ([#278](https://github.com/blinkbitcoin/shared-workflows/issues/278)) ([25501b0](https://github.com/blinkbitcoin/shared-workflows/commit/25501b00d5cb4b1e55eb80764f604cb26867cb5d))

## [0.14.1](https://github.com/blinkbitcoin/shared-workflows/compare/app-tooling-v0.14.0...app-tooling-v0.14.1) (2026-12-19)


### Bug Fixes

* **app-tooling:** bump @biomejs/biome from 2.6.9 to 2.6.10 ([#268](https://github.com/blinkbitcoin/shared-workflows/issues/268)) ([d89feed](https://github.com/blinkbitcoin/shared-workflows/commit/d89feedcbb51ed76a18c95878a8303f41bd92b03))
* **app-tooling:** bump @testing-library/react-native ([#267](https://github.com/blinkbitcoin/shared-workflows/issues/267)) ([753ff53](https://github.com/blinkbitcoin/shared-workflows/commit/753ff536cfe5728d5b77242fecb79aff9615370f))
* **app-tooling:** bump expo-doctor ([#270](https://github.com/blinkbitcoin/shared-workflows/issues/270)) ([179b00a](https://github.com/blinkbitcoin/shared-workflows/commit/179b00aabfdf30437f4b0d9ddad6b13626620fb7))
* **app-tooling:** bump knip ([#266](https://github.com/blinkbitcoin/shared-workflows/issues/266)) ([f16c3e9](https://github.com/blinkbitcoin/shared-workflows/commit/f16c3e9e82cca3c1e92acaca88b98fa3beccae9f))
* **app-tooling:** bump lefthook from 2.2.4 to 2.3.2 in /packages/app-tooling/sync/dev-dependencies ([#269](https://github.com/blinkbitcoin/shared-workflows/issues/269)) ([6b2c189](https://github.com/blinkbitcoin/shared-workflows/commit/6b2c1896e604db91e7244713058cee38406a16f0))
* **app-tooling:** name a lockfile pinned through git, and bring the Android smoke back ([#279](https://github.com/blinkbitcoin/shared-workflows/issues/279)) ([de07cb3](https://github.com/blinkbitcoin/shared-workflows/commit/de07cb30607907f341373e2cdd9688355a4b1b22))
* **test:** mark dependency fixture trees ([#259](https://github.com/blinkbitcoin/shared-workflows/issues/259)) ([8a6583d](https://github.com/blinkbitcoin/shared-workflows/commit/8a6583df57dc43b70b16881a654a352ba0493b21))

## [0.14.0](https://github.com/blinkbitcoin/shared-workflows/compare/app-tooling-v0.13.0...app-tooling-v0.14.0) (2026-12-12)


### Features

* **app-tooling:** sync-tooling removes prettier from an app it adopts, as it removes eslint ([#272](https://github.com/blinkbitcoin/shared-workflows/issues/272)) ([2469c23](https://github.com/blinkbitcoin/shared-workflows/commit/2469c23c945d26455eab348e096c22770b9e7bcc))


### Bug Fixes

* **app-tooling:** the pre-push unit hook runs every test on a repository's first push ([#271](https://github.com/blinkbitcoin/shared-workflows/issues/271)) ([71f8aa1](https://github.com/blinkbitcoin/shared-workflows/commit/71f8aa1b5bd80917ebffce56e1eb955ed4f536df))

## [0.13.0](https://github.com/blinkbitcoin/shared-workflows/compare/app-tooling-v0.12.0...app-tooling-v0.13.0) (2026-12-11)


### ⚠ BREAKING CHANGES

* **app-tooling:** the contract's one-pin.one-commit row fails a caller on a tag or branch (@v0, @v0.30, @main); pin the release's full commit SHA with its # vX.Y.Z beside it.
* **app-tooling:** set up and adopt apps with sync-tooling, on oxlint, Xcode 27 and Android 37
* **workflows:** publish-ota.yml's `rollout` input goes from 0-100 with default 0 to 1-100 with default 100. No working caller breaks: eoas rejected both 0 and 100 under the old flags, so no publish through this workflow ever succeeded.
* **app-tooling:** a bare app that calls build-android.yml or publish-internal.yml must have an android/app/build.gradle (or .kts) that reads the four ANDROID_UPLOAD_* Gradle properties, or its Contract job fails file-mentions.android-release-signing.
* **app-tooling:** an app whose dependencies or optionalDependencies pin a prerelease (2.0.0-beta.3) fails its weekly ci-dependency-age job until the dependencyAge section of its app-tooling.json names the package with the reason it ships ({ "name", "version", "reason", "until"? }), or the pin moves to a stable release.
* **app-tooling:** the contract gains a required row, runtime-prereleases.package-json, of a new kind, runtime-prereleases. An app whose dependencies or optionalDependencies name a prerelease, exact or as a range bound (^2.0.0-beta5), fails its Contract job on the pin bump until the dependencyAge section of its app-tooling.json names the package with the reason it ships, or the dependency moves to a stable release.
* **workflows:** test-e2e.yml's ios-configuration default moves from Debug to empty, which builds an Expo app's iOS E2E as Release. A Release bundle reads .env.production, so an Expo caller passes the values its iOS E2E needs, such as its mock API's URL, in environment-variables, or passes ios-configuration: Debug to keep the old behaviour. A bare app stays on Debug; Android is unaffected.
* **app-tooling:** an app whose oxlint configuration comes from createOxlintConfig now fails its lint gate on any control, text input or image without an accessible name. Name them or mark them decorative (accessible={false}), pass the app's own components through `a11y`, turn the rule off for a shrinking list of files in `overrides`, or opt out with `a11y: false`. See "Accessible names" in docs/consumer-guide.md.

### Features

* **app-tooling:** catch a prerelease range that ships, on every pull request ([2294d3b](https://github.com/blinkbitcoin/shared-workflows/commit/2294d3be302c5de109f9804aa426a057cb985d16))
* **app-tooling:** hold a bare app's Android release signing to the upload-key properties ([2294d3b](https://github.com/blinkbitcoin/shared-workflows/commit/2294d3be302c5de109f9804aa426a057cb985d16))
* **app-tooling:** make a prerelease that ships a recorded decision ([2294d3b](https://github.com/blinkbitcoin/shared-workflows/commit/2294d3be302c5de109f9804aa426a057cb985d16))
* **app-tooling:** set up and adopt apps with sync-tooling, on oxlint, Xcode 27 and Android 37 ([2294d3b](https://github.com/blinkbitcoin/shared-workflows/commit/2294d3be302c5de109f9804aa426a057cb985d16))
* **app-tooling:** the oxlint preset requires an accessible name on every control, input and image ([2294d3b](https://github.com/blinkbitcoin/shared-workflows/commit/2294d3be302c5de109f9804aa426a057cb985d16))
* **self:** run a bare React Native test app in Self smoke ([#261](https://github.com/blinkbitcoin/shared-workflows/issues/261)) ([c5202ae](https://github.com/blinkbitcoin/shared-workflows/commit/c5202ae2ec1fafdcc21b21947c03351a819c0294))
* **workflows:** iOS E2E builds an Expo app as Release and a bare app as Debug ([2294d3b](https://github.com/blinkbitcoin/shared-workflows/commit/2294d3be302c5de109f9804aa426a057cb985d16))


### Bug Fixes

* **app-tooling:** refuse a tag pin, one commit everywhere ([#263](https://github.com/blinkbitcoin/shared-workflows/issues/263)) ([03ef8c6](https://github.com/blinkbitcoin/shared-workflows/commit/03ef8c646d78be55c862b8ff8ce0be68665a817a))
* **workflows:** publish OTA with eoas 3.2.8's real flags, rollout 1-100 ([2294d3b](https://github.com/blinkbitcoin/shared-workflows/commit/2294d3be302c5de109f9804aa426a057cb985d16))

## [0.12.0](https://github.com/blinkbitcoin/shared-workflows/compare/app-tooling-v0.11.0...app-tooling-v0.12.0) (2026-10-08)


### Features

* **app-tooling:** run msw 3 under the Expo Jest preset ([#253](https://github.com/blinkbitcoin/shared-workflows/issues/253)) ([0c692f9](https://github.com/blinkbitcoin/shared-workflows/commit/0c692f9cc1b9c234920f5b70cdc4f83e8244d225))

## [0.11.0](https://github.com/blinkbitcoin/shared-workflows/compare/app-tooling-v0.10.0...app-tooling-v0.11.0) (2026-10-08)


### ⚠ BREAKING CHANGES

* **app-tooling:** these subpaths are no longer importable; run each as the program of the same name instead: check-tool-versions, check-contract, check-docs-tables, check-diagrams, check-shell-locale, check-make-target-names, check-workflow-names, check-coverage-empty, check-lockfile, fix-tooling-pin, check-make-recipes, gen-badges, gen-coverage-badge, gen-status-badge, gen-store-notes, check-test-siblings, check-ignored-directories, check-docs, check-licenses, check-skills, check-release, install-gems, test-app, check-code-scanning, resolve-code-scanning-config, check-security, doctor, serve-dist, build-web, check-prebuild, test-scripts and help. check-ports exports only main, and llm no longer exports ADAPTERS.

### Features

* **app-tooling:** --help on every program ([#220](https://github.com/blinkbitcoin/shared-workflows/issues/220)) ([7ae0b62](https://github.com/blinkbitcoin/shared-workflows/commit/7ae0b62f23e9c840a0c8e1b0a3d4ad0d4df24de1))
* **app-tooling:** trace-run shows where a GitHub Actions run spent its time ([#245](https://github.com/blinkbitcoin/shared-workflows/issues/245)) ([12377f6](https://github.com/blinkbitcoin/shared-workflows/commit/12377f6acf22e10892fad77a603e767043baeb90))
* **lib:** time every grouped phase in the scripts, in the log and the job summary ([#243](https://github.com/blinkbitcoin/shared-workflows/issues/243)) ([374b128](https://github.com/blinkbitcoin/shared-workflows/commit/374b1285cf5f333ec5d2c8570dffec761de6ab99))
* **workflows:** let check-security run twice in one workflow run ([#217](https://github.com/blinkbitcoin/shared-workflows/issues/217)) ([c4473bb](https://github.com/blinkbitcoin/shared-workflows/commit/c4473bb9837cf8d2aa35efc4203abb288c13f964))


### Bug Fixes

* **app-tooling:** ship LICENSE and CHANGELOG in the package ([#218](https://github.com/blinkbitcoin/shared-workflows/issues/218)) ([d97d84f](https://github.com/blinkbitcoin/shared-workflows/commit/d97d84ffea4c149b4724f6a5d31f357c8b2adaf6))
* close review batch 1 gaps in env validation, the contract check, caches and slow tests ([#212](https://github.com/blinkbitcoin/shared-workflows/issues/212)) ([c9be4d5](https://github.com/blinkbitcoin/shared-workflows/commit/c9be4d5ef89d53409190d5d1075247bf824d7395))
* **e2e:** never nap longer than a second in the Maestro watchdog ([#248](https://github.com/blinkbitcoin/shared-workflows/issues/248)) ([debe6ec](https://github.com/blinkbitcoin/shared-workflows/commit/debe6ece2d3108e4d881fe6f06e8ba1cb4d3e48a))
* **release:** take first matches without piping into head -1 ([#235](https://github.com/blinkbitcoin/shared-workflows/issues/235)) ([b1399eb](https://github.com/blinkbitcoin/shared-workflows/commit/b1399eb32c3bd805f1206bd8131335ba225ef46b))
* stop failures reading as success, and share the helpers scripts rewrote ([#227](https://github.com/blinkbitcoin/shared-workflows/issues/227)) ([90a465a](https://github.com/blinkbitcoin/shared-workflows/commit/90a465a4f6b52b3316985344a34b5560f9d50763))


### Refactoring

* **app-tooling:** narrow what program subpaths export ([#223](https://github.com/blinkbitcoin/shared-workflows/issues/223)) ([3f7716d](https://github.com/blinkbitcoin/shared-workflows/commit/3f7716db86f62043087c61a429cc4354a991ea9a))

## [0.10.0](https://github.com/blinkbitcoin/shared-workflows/compare/app-tooling-v0.9.1...app-tooling-v0.10.0) (2026-10-03)


### Features

* **workflows:** let the first internal Play upload be a draft, as a never-published app requires ([#209](https://github.com/blinkbitcoin/shared-workflows/issues/209)) ([849f021](https://github.com/blinkbitcoin/shared-workflows/commit/849f0213c6883802e45490e58cf1f8f7a66c9d53))

## [0.9.1](https://github.com/blinkbitcoin/shared-workflows/compare/app-tooling-v0.9.0...app-tooling-v0.9.1) (2026-10-03)


### Bug Fixes

* **app-tooling:** keep the fastlane lanes ASCII-only so a non-UTF-8 locale can load them ([#206](https://github.com/blinkbitcoin/shared-workflows/issues/206)) ([03b8d5b](https://github.com/blinkbitcoin/shared-workflows/commit/03b8d5b9719fb842b9e51a4e7bb4d3972fd3e554))

## [0.9.0](https://github.com/blinkbitcoin/shared-workflows/compare/app-tooling-v0.8.1...app-tooling-v0.9.0) (2026-10-02)


### Features

* **app-tooling:** check-prebuild runs a prebuild and checks its output against config ([#194](https://github.com/blinkbitcoin/shared-workflows/issues/194)) ([291d059](https://github.com/blinkbitcoin/shared-workflows/commit/291d059a32c41bbe2de4817bd53ac0b3512d2242))
* **app-tooling:** one program for each Makefile recipe that carried logic ([#197](https://github.com/blinkbitcoin/shared-workflows/issues/197)) ([abef718](https://github.com/blinkbitcoin/shared-workflows/commit/abef718674dfea2b77bc0ed6aad385e3cdef8ad4))
* **app-tooling:** security defaults the family ships, so an app keeps only its own ([#196](https://github.com/blinkbitcoin/shared-workflows/issues/196)) ([3835046](https://github.com/blinkbitcoin/shared-workflows/commit/383504685f0d96075305647ab8bef26386392cae))
* **app-tooling:** test-scripts holds an app's own Node scripts to their tests at 100% ([#195](https://github.com/blinkbitcoin/shared-workflows/issues/195)) ([1541fc5](https://github.com/blinkbitcoin/shared-workflows/commit/1541fc5161d7fbbf90c970d96784db6385505a32))
* **app-tooling:** the ports, the bare-port guard and the web export an Expo app wrote itself ([#192](https://github.com/blinkbitcoin/shared-workflows/issues/192)) ([6bc4686](https://github.com/blinkbitcoin/shared-workflows/commit/6bc4686195bc59f2097d165081054af237fb9eda))
* **app-tooling:** the store lanes ship in the package, an app's Fastfile is one import ([#198](https://github.com/blinkbitcoin/shared-workflows/issues/198)) ([a0d867c](https://github.com/blinkbitcoin/shared-workflows/commit/a0d867c1fde9d85729d53502a7f7ac0f8139ae7c))
* **workflows:** test-e2e starts and stops the app's mock API from one command ([#193](https://github.com/blinkbitcoin/shared-workflows/issues/193)) ([2775056](https://github.com/blinkbitcoin/shared-workflows/commit/2775056e6a2ab2fbcb6bfe8d6713d7d2089aabbb))
* **workflows:** whole-pipeline workflows for internal, beta, production and the store listing ([#190](https://github.com/blinkbitcoin/shared-workflows/issues/190)) ([ed651dd](https://github.com/blinkbitcoin/shared-workflows/commit/ed651dd31360f6c182af01adbe6747f5a341843a))


### Bug Fixes

* **app-tooling:** the contract check accepts the Expo presets as the .workflows exclusion ([#191](https://github.com/blinkbitcoin/shared-workflows/issues/191)) ([832eca3](https://github.com/blinkbitcoin/shared-workflows/commit/832eca33d310ac801bb8076d992eaf8ce37cf2b4))

## [0.8.1](https://github.com/blinkbitcoin/shared-workflows/compare/app-tooling-v0.8.0...app-tooling-v0.8.1) (2026-10-01)


### Bug Fixes

* **app-tooling:** the Expo presets keep .workflows/ out, and the Biome check follows extends ([#187](https://github.com/blinkbitcoin/shared-workflows/issues/187)) ([d569f5b](https://github.com/blinkbitcoin/shared-workflows/commit/d569f5b8394112c21a7c4f0ee14ce6b83f60754f))

## [0.8.0](https://github.com/blinkbitcoin/shared-workflows/compare/app-tooling-v0.7.0...app-tooling-v0.8.0) (2026-10-01)


### Features

* **app-tooling:** a store-notes app suite, the environment-variables rule, and the chain tested here ([#184](https://github.com/blinkbitcoin/shared-workflows/issues/184)) ([3107d86](https://github.com/blinkbitcoin/shared-workflows/commit/3107d8652805aad5baa474e87c1d0da82f032004))

## [0.7.0](https://github.com/blinkbitcoin/shared-workflows/compare/app-tooling-v0.6.2...app-tooling-v0.7.0) (2026-10-01)


### Features

* **app-tooling:** ship check-skills, the runner for every skill's offline tests ([#179](https://github.com/blinkbitcoin/shared-workflows/issues/179)) ([5a20ec8](https://github.com/blinkbitcoin/shared-workflows/commit/5a20ec803a270d73b323ccf884b8986f642a9bb0))

## [0.6.2](https://github.com/blinkbitcoin/shared-workflows/compare/app-tooling-v0.6.1...app-tooling-v0.6.2) (2026-10-01)


### Bug Fixes

* **app-tooling:** accept nested pnpm peer suffixes and honour scripts-script ([#175](https://github.com/blinkbitcoin/shared-workflows/issues/175)) ([22ace35](https://github.com/blinkbitcoin/shared-workflows/commit/22ace35105e88cc22f897f852ecd11ab2f43ba46))
* **e2e:** launch the Android activity the package declares, not a guessed one ([#178](https://github.com/blinkbitcoin/shared-workflows/issues/178)) ([9018603](https://github.com/blinkbitcoin/shared-workflows/commit/9018603c1dbd1e8d0daedc3b49f4690b8381b298))

## [0.6.1](https://github.com/blinkbitcoin/shared-workflows/compare/app-tooling-v0.6.0...app-tooling-v0.6.1) (2026-10-01)


### Bug Fixes

* **app-tooling:** check the contract under the callers' working-directory ([#173](https://github.com/blinkbitcoin/shared-workflows/issues/173)) ([ba483bc](https://github.com/blinkbitcoin/shared-workflows/commit/ba483bcaaba1d2b3988d21337ff0b0bc3c7eb70c))
* **workflows:** close three gaps in the bare React Native support ([#170](https://github.com/blinkbitcoin/shared-workflows/issues/170)) ([5aaa33f](https://github.com/blinkbitcoin/shared-workflows/commit/5aaa33f42a6c9a6d3442ea214e8432aaa8419756))

## [0.6.0](https://github.com/blinkbitcoin/shared-workflows/compare/app-tooling-v0.5.0...app-tooling-v0.6.0) (2026-10-01)


### Features

* **workflows:** build a bare React Native app as well as an Expo one ([#167](https://github.com/blinkbitcoin/shared-workflows/issues/167)) ([c00ba1e](https://github.com/blinkbitcoin/shared-workflows/commit/c00ba1e4cab23b05aa6430fd0ebb988aea4adcdd))

## [0.5.0](https://github.com/blinkbitcoin/shared-workflows/compare/app-tooling-v0.4.0...app-tooling-v0.5.0) (2026-10-01)


### Features

* **workflows:** read a bare React Native app in the contract, check.yml and the scanners ([#164](https://github.com/blinkbitcoin/shared-workflows/issues/164)) ([fd83627](https://github.com/blinkbitcoin/shared-workflows/commit/fd83627d7282de334c20803574511a1e00d5f868))

## [0.4.0](https://github.com/blinkbitcoin/shared-workflows/compare/app-tooling-v0.3.0...app-tooling-v0.4.0) (2026-09-30)


### ⚠ BREAKING CHANGES

* **workflows:** a consumer's scripts/e2e/maestro-ios.sh and scripts/e2e/maestro-android.sh now fail the contract check (no-copy.e2e-suite), and scripts/e2e/serve-dist.mjs with its test fails no-copy.serve-dist. Run the package's e2e/ copies with your ports exported, and start the preview server as pnpm exec serve-dist.

### Features

* **workflows:** ship the Maestro suite runners and the web preview server for a laptop ([#161](https://github.com/blinkbitcoin/shared-workflows/issues/161)) ([0dafa26](https://github.com/blinkbitcoin/shared-workflows/commit/0dafa2652ae720f2fb04f0b0cdce030b599034a6))

## [0.3.0](https://github.com/blinkbitcoin/shared-workflows/compare/app-tooling-v0.2.0...app-tooling-v0.3.0) (2026-09-30)


### ⚠ BREAKING CHANGES

* **workflows:** a consumer's scripts/release/verify-*.sh, scripts/release/lib/verify-common.sh, scripts/setup/ and scripts/doctor.mjs now fail the contract check (no-copy.release-verify, no-copy.setup). Point the verify lanes at node_modules/@blinkbitcoin/app-tooling/release/ and run them from the repository root. Run setup from node_modules/@blinkbitcoin/app-tooling/setup/ and use `pnpm exec doctor`.

### Features

* **workflows:** ship the release verifiers, the machine setup and the doctor ([#158](https://github.com/blinkbitcoin/shared-workflows/issues/158)) ([334aa10](https://github.com/blinkbitcoin/shared-workflows/commit/334aa10ed60ae8f03348f671da5d8ac4ee42e0f1))

## [0.2.0](https://github.com/blinkbitcoin/shared-workflows/compare/app-tooling-v0.1.1...app-tooling-v0.2.0) (2026-09-30)


### ⚠ BREAKING CHANGES

* **workflows:** a consumer's scripts/security/ is now a no-copy.security failure in the contract check. Delete it, keep security-settings.json (add "rules" to jobs.code for your own Semgrep rules), and run the package's check-security locally. The file.security-* rows are gone.

### Features

* **workflows:** ship the security scanners instead of requiring each consumer to ([#155](https://github.com/blinkbitcoin/shared-workflows/issues/155)) ([92caa95](https://github.com/blinkbitcoin/shared-workflows/commit/92caa95b7028b3d3c2c4a55fca1cbccebce02127))

## [0.1.1](https://github.com/blinkbitcoin/shared-workflows/compare/app-tooling-v0.1.0...app-tooling-v0.1.1) (2026-09-30)


### Bug Fixes

* **app-tooling:** accept pnpm's peer suffix on the pinned lockfile entry ([#151](https://github.com/blinkbitcoin/shared-workflows/issues/151)) ([a335910](https://github.com/blinkbitcoin/shared-workflows/commit/a3359108e8e279d2cb22310a54522821ee133c44))

## [0.1.0](https://github.com/blinkbitcoin/shared-workflows/compare/app-tooling-v0.10.0...app-tooling-v0.1.0) (2026-09-30)


### ⚠ BREAKING CHANGES

* **workflows:** check-security.yml's `deps` input is `dependencies`, and the consumer's security settings program must print `dependencies=` instead of `deps=` (its `jobs.deps` key becomes `jobs.dependencies`).
* **workflows:** every caller renames its uses: paths, with: keys and the outputs it reads, and the consumer renames its package scripts and security files. check-code.yml, check-unit.yml, check-e2e.yml, check-codeql.yml and publish-promotion-retry.yml are check.yml, test-unit.yml, test-e2e.yml, check-code-scanning.yml and publish-retry.yml. Inputs: build-env and env-json -> environment-variables; xcode -> xcode-version; ios-signing and android-signing -> *-signing-enabled; release-meta-artifact -> build-info-artifact (default build-info); publish-store runner -> macos-enabled, ruby -> ruby-enabled, lane-args -> lane-arguments; publish-github-release tag -> release-tag; build-web playwright -> e2e, export-script -> build-script, export-args -> build-arguments, output-dir -> output-directory, playwright-browsers -> e2e-browsers; test-e2e maestro-flows, maestro-include-tags, maestro-exclude-tags -> flows, include-tags, exclude-tags, *-artifact-name -> *-artifact; test-unit test-script -> unit-script, scripts-test-script -> scripts-script; check-security openant -> review-codebase, sarif-upload -> sarif-upload-enabled; publish-badges render-script -> badges-script, badge-dir -> badge-directory; config-file -> configuration-file. Outputs: fp-ios/fp-android -> fingerprint-ios/ fingerprint-android, pr-release tag-name -> release-tag. The security settings file is security-settings.json, resolved by scripts/security/settings.mjs; the codebase review runner is scripts/security/review-codebase.sh. No alias is kept.
* **app-tooling:** the package's programs and exports are renamed: render-badges -> gen-badges, coverage-badge -> gen-coverage-badge, status-badge -> gen-status-badge, store-notes -> gen-store-notes, make-help -> help, check-consumer-contract -> check-contract. A consumer that runs any of them (pnpm exec, npx, a package.json script or a make recipe) calls the new name. No alias is kept.
* **app-tooling:** @blinkbitcoin/dev-config and @blinkbitcoin/expo-tooling are replaced by @blinkbitcoin/app-tooling. A consumer depends on github:blinkbitcoin/shared-workflows#<sha>&path:/packages/app-tooling, calls node_modules/@blinkbitcoin/app-tooling/... where it called node_modules/@blinkbitcoin/dev-config/..., imports @blinkbitcoin/app-tooling/expo/<preset> where it imported @blinkbitcoin/expo-tooling/<preset>, and renames dev-config.json to app-tooling.json.

### Miscellaneous

* **release:** pin the first published version to 0.1.0 ([bc44e7a](https://github.com/blinkbitcoin/shared-workflows/commit/bc44e7a600678bdaf20bc6c517ce7d2ec71ac395))


### Refactoring

* **app-tooling:** name every program and make target family-stem ([#143](https://github.com/blinkbitcoin/shared-workflows/issues/143)) ([a4bbdc0](https://github.com/blinkbitcoin/shared-workflows/commit/a4bbdc0c7d4d9f30ff08a02607ffbcadb05c4596))
* **app-tooling:** one package, @blinkbitcoin/app-tooling, replaces dev-config and expo-tooling ([#141](https://github.com/blinkbitcoin/shared-workflows/issues/141)) ([7e96f2e](https://github.com/blinkbitcoin/shared-workflows/commit/7e96f2ee6984ec34c355101f4a3e72b2383c27cc))
* **workflows:** dependencies, not deps, in every interface ([#145](https://github.com/blinkbitcoin/shared-workflows/issues/145)) ([b4bc2ee](https://github.com/blinkbitcoin/shared-workflows/commit/b4bc2ee0be478af0dc8ac1d6eedbe0015c8de656))
* **workflows:** one family-stem name per workflow, input, job and gate ([#144](https://github.com/blinkbitcoin/shared-workflows/issues/144)) ([bb1c403](https://github.com/blinkbitcoin/shared-workflows/commit/bb1c403a2c8ef96af9fb8d320233ff2cfa69fb69))

## [0.10.0](https://github.com/blinkbitcoin/shared-workflows/compare/dev-config-v0.9.0...dev-config-v0.10.0) (2026-09-30)


### Features

* **dev-config:** hold every call and package to one shared-workflows commit ([#126](https://github.com/blinkbitcoin/shared-workflows/issues/126)) ([ea3454d](https://github.com/blinkbitcoin/shared-workflows/commit/ea3454d520d730d4a20b87d14786f1020a00128d))
* **dev-config:** hold every make recipe to one call of a tested script ([#128](https://github.com/blinkbitcoin/shared-workflows/issues/128)) ([bfad6fb](https://github.com/blinkbitcoin/shared-workflows/commit/bfad6fb5d549ebd42f19acd21fb00d36282fc310))
* **dev-config:** ship the i18n, codegen, secrets and CI lint checks for a laptop ([#127](https://github.com/blinkbitcoin/shared-workflows/issues/127)) ([f142e12](https://github.com/blinkbitcoin/shared-workflows/commit/f142e1249766cd62988062f510f2923dc36fa58f))

## [0.9.0](https://github.com/blinkbitcoin/shared-workflows/compare/dev-config-v0.8.0...dev-config-v0.9.0) (2026-09-29)


### Features

* **dev-config:** block a consumer that holds a copy of what this family ships ([#118](https://github.com/blinkbitcoin/shared-workflows/issues/118)) ([3121715](https://github.com/blinkbitcoin/shared-workflows/commit/3121715a4b9eccb2814699b9956066c9ffa41076))
* **dev-config:** strict guard options, and build-info.sh --standalone for a laptop ([#119](https://github.com/blinkbitcoin/shared-workflows/issues/119)) ([7f2e619](https://github.com/blinkbitcoin/shared-workflows/commit/7f2e619b9aebd5ba08999804747f1a0d26c4c855))


### Bug Fixes

* **actions:** install Maestro from its checksummed release archive, not curl|bash ([#122](https://github.com/blinkbitcoin/shared-workflows/issues/122)) ([6497296](https://github.com/blinkbitcoin/shared-workflows/commit/6497296d09a9a63988c4bd0345000511a37e1c8c))

## [0.8.0](https://github.com/blinkbitcoin/shared-workflows/compare/dev-config-v0.7.0...dev-config-v0.8.0) (2026-09-28)


### Features

* **ci:** publish a Security badge from check-security.yml's verdict ([#115](https://github.com/blinkbitcoin/shared-workflows/issues/115)) ([5586a23](https://github.com/blinkbitcoin/shared-workflows/commit/5586a23892557a3983342ea5adb260e3be0361ec))

## [0.7.0](https://github.com/blinkbitcoin/shared-workflows/compare/dev-config-v0.6.0...dev-config-v0.7.0) (2026-09-28)


### Features

* **dev-config:** hold every call a consumer makes to the workflows' declared interfaces ([#105](https://github.com/blinkbitcoin/shared-workflows/issues/105)) ([4d0c337](https://github.com/blinkbitcoin/shared-workflows/commit/4d0c337f78823f5ee0f3e64b9e5450def0d960b9))
* **dev-config:** ship the release scripts a consumer runs on a laptop ([#109](https://github.com/blinkbitcoin/shared-workflows/issues/109)) ([aa03be4](https://github.com/blinkbitcoin/shared-workflows/commit/aa03be4b4e383b8193521c86c1e5d49ca2b01cc1))
* **dev-config:** ship the repository guards the template wrote ([#108](https://github.com/blinkbitcoin/shared-workflows/issues/108)) ([6e6cde1](https://github.com/blinkbitcoin/shared-workflows/commit/6e6cde16f487ee09f9c1ca8cea6dbf90f654be5e))

## [0.6.0](https://github.com/blinkbitcoin/shared-workflows/compare/dev-config-v0.5.0...dev-config-v0.6.0) (2026-09-24)


### Features

* **workflows:** run the release-time security scanners in check-security.yml ([#82](https://github.com/blinkbitcoin/shared-workflows/issues/82)) ([521834e](https://github.com/blinkbitcoin/shared-workflows/commit/521834ee99e6ec5518873f9ee7fa7ff9be12cfe8))

## [0.5.0](https://github.com/blinkbitcoin/shared-workflows/compare/dev-config-v0.4.0...dev-config-v0.5.0) (2026-09-24)


### Features

* **ci:** add check-security.yml, the reusable security scanning workflow ([#74](https://github.com/blinkbitcoin/shared-workflows/issues/74)) ([1c5bc73](https://github.com/blinkbitcoin/shared-workflows/commit/1c5bc7329bdfc9d889d898591b96f5fd3f5b9d1f))

## [0.4.0](https://github.com/blinkbitcoin/shared-workflows/compare/dev-config-v0.3.1...dev-config-v0.4.0) (2026-09-23)


### ⚠ BREAKING CHANGES

* **workflows:** callers must update their uses: paths. checks.yml -> check-code.yml, unit.yml -> check-unit.yml, codeql.yml -> check-codeql.yml, e2e.yml -> check-e2e.yml, expo-prepare.yml -> build-prepare.yml, expo-build-ios.yml -> build-ios.yml, expo-build-android.yml -> build-android.yml, web.yml -> build-web.yml, badges.yml -> publish-badges.yml, expo-ota-publish.yml -> publish-ota.yml, fastlane-lane.yml -> publish-store.yml, github-release.yml -> publish-github-release.yml, release-pr-notes.yml -> pr-release-notes.yml. pr-title.yml and pr-closed.yml keep their names.

### Features

* **workflows:** prefix reusable workflow filenames by pipeline stage ([#64](https://github.com/blinkbitcoin/shared-workflows/issues/64)) ([aac1f48](https://github.com/blinkbitcoin/shared-workflows/commit/aac1f48afa437fa67d45bde742e2a05eced810bd))

## [0.3.1](https://github.com/blinkbitcoin/shared-workflows/compare/dev-config-v0.3.0...dev-config-v0.3.1) (2026-09-23)


### Bug Fixes

* **checks:** add zizmor and a gitleaks history scan, and check every make ci gate runs in CI ([#62](https://github.com/blinkbitcoin/shared-workflows/issues/62)) ([20ee209](https://github.com/blinkbitcoin/shared-workflows/commit/20ee20946eba1aeab89150cbf1c403dab8736a30))

## [0.3.0](https://github.com/blinkbitcoin/shared-workflows/compare/dev-config-v0.2.0...dev-config-v0.3.0) (2026-09-22)


### Features

* **checks:** answer "would these workflows work here?" without spending runners ([#56](https://github.com/blinkbitcoin/shared-workflows/issues/56)) ([f614b79](https://github.com/blinkbitcoin/shared-workflows/commit/f614b79108fdbf7a866fa08e9038e16ea8dc9397))

## [0.2.0](https://github.com/blinkbitcoin/shared-workflows/compare/dev-config-v0.1.0...dev-config-v0.2.0) (2026-09-22)


### Features

* **checks:** report the whole consumer contract in one job, not one red at a time ([#51](https://github.com/blinkbitcoin/shared-workflows/issues/51)) ([2975b2f](https://github.com/blinkbitcoin/shared-workflows/commit/2975b2f79ed268b93d809d8d7bed9c94474679e9))

## [0.1.0](https://github.com/blinkbitcoin/shared-workflows/compare/dev-config-v0.1.0...dev-config-v0.1.0) (2026-09-17)


### Features

* **dev-config:** one pinned tool table, checked instead of asserted ([#7](https://github.com/blinkbitcoin/shared-workflows/issues/7)) ([43e4b70](https://github.com/blinkbitcoin/shared-workflows/commit/43e4b70172272a631f87ace9d68de452e28e5b7c))


### Miscellaneous

* **release:** pin the first published version to 0.1.0 ([bc44e7a](https://github.com/blinkbitcoin/shared-workflows/commit/bc44e7a600678bdaf20bc6c517ce7d2ec71ac395))
