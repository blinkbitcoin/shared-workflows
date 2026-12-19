# build-prepare

`build-prepare.yml` against the fixture consumer
(`blinkbitcoin/react-native-mobile-template`, passed as the `repository`
input). It checks that Prepare succeeds, uploads `build-info` and reserves the
build tag `v0.10.3-build.1272`.

## Why this passes `repository`

act runs in this repository's snapshot, so here `github.sha` is the snapshot,
while the checkout step puts the consumer's commit at HEAD. Without a
`release-tag`, `scripts/release/target-sha.sh` takes that checked-out commit
(`git rev-parse HEAD` in the consumer root), never `github.sha`. The build tag,
the green gate and `build-info.json` therefore name a commit the consumer has.
Before the fix, `reserve-tag` had to be off here: the tag named the snapshot's
commit and GitHub answered 422 "Object does not exist". The `reserve-tag: true`
and the `github.refs` entry in `expect.json` keep it fixed.
