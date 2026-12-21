# Changelog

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
