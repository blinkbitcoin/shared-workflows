# Changelog

## [0.2.1](https://github.com/blinkbitcoin/shared-workflows/compare/shard-runner-v0.2.0...shard-runner-v0.2.1) (2026-12-30)


### Bug Fixes

* **app-tooling:** move biome, oxlint, knip and playwright to their newest eligible releases ([#338](https://github.com/blinkbitcoin/shared-workflows/issues/338)) ([853b986](https://github.com/blinkbitcoin/shared-workflows/commit/853b98668cd73e23cfacdb2b5ea1da832345547a))

## [0.2.0](https://github.com/blinkbitcoin/shared-workflows/compare/shard-runner-v0.1.1...shard-runner-v0.2.0) (2026-12-29)


### Features

* **shard-runner:** write the package in TypeScript, and ship its generated types ([#326](https://github.com/blinkbitcoin/shared-workflows/issues/326)) ([8cfbddb](https://github.com/blinkbitcoin/shared-workflows/commit/8cfbddbaf219b0ecc0af09d5bdebc577afa5ccb8))


### Bug Fixes

* **shard-runner:** run the command on a Namespace machine, with the shard in all of it ([#327](https://github.com/blinkbitcoin/shared-workflows/issues/327)) ([fdd4733](https://github.com/blinkbitcoin/shared-workflows/commit/fdd4733a9ddb67e844418bc1c7830ebd2e8fd2be))
* **story-contract:** let propose run from the installed package, and correct the docs ([#323](https://github.com/blinkbitcoin/shared-workflows/issues/323)) ([f2a7a91](https://github.com/blinkbitcoin/shared-workflows/commit/f2a7a9108bfafa8a372ff0dd596b4d2ab3aa13fd))

## [0.1.1](https://github.com/blinkbitcoin/shared-workflows/compare/shard-runner-v0.1.0...shard-runner-v0.1.1) (2026-12-21)


### Bug Fixes

* run shard-runner when it is started through node_modules/.bin ([#298](https://github.com/blinkbitcoin/shared-workflows/issues/298)) ([5042474](https://github.com/blinkbitcoin/shared-workflows/commit/50424744cd7486ee398d638b11813962517b6c73))
* **tooling:** re-export shard-runner's modules through their .mjs paths, as TypeScript requires ([#302](https://github.com/blinkbitcoin/shared-workflows/issues/302)) ([9415def](https://github.com/blinkbitcoin/shared-workflows/commit/9415def4504f095077ef229409ef44f261ba8fd6))

## [0.1.0](https://github.com/blinkbitcoin/shared-workflows/compare/shard-runner-v0.1.0...shard-runner-v0.1.0) (2026-12-19)


### Features

* add @blinkbitcoin/story-contract and @blinkbitcoin/shard-runner ([#282](https://github.com/blinkbitcoin/shared-workflows/issues/282)) ([a40d53d](https://github.com/blinkbitcoin/shared-workflows/commit/a40d53d2df0916bcd7b4cf886017fc0f05c4bf63))


### Miscellaneous

* **release:** pin the first published version to 0.1.0 ([bc44e7a](https://github.com/blinkbitcoin/shared-workflows/commit/bc44e7a600678bdaf20bc6c517ce7d2ec71ac395))

## 0.1.0

- Initial release of `@blinkbitcoin/shard-runner`: story-slice sharding (`namespace`, `area`, `group`, `family`), pluggable provider registry, Namespace.so (`nsc`) adapter, local parallel emulator adapter, bounded-concurrency orchestrator with guaranteed teardown, and CLI.
