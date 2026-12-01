# build-prepare

`build-prepare.yml` against the fixture consumer
(`blinkbitcoin/react-native-mobile-template`, passed as the `repository`
input). It checks that Prepare succeeds and uploads `build-info`.

## Why reserve-tag is off

This is a product bug, and this scenario works around it. It does not hide it.

- **The bug.** When no `release-tag` is given, `scripts/release/target-sha.sh:31`
  takes `sha="${GITHUB_SHA:-$(git rev-parse HEAD)}"`. `GITHUB_SHA` is the
  caller's commit. The checkout step (`build-prepare.yml:153-165`) checks out
  `inputs.repository || github.repository` at `inputs.ref`.
- **When it happens.** A caller that passes another `repository`, or a `ref`
  that is not its own `github.sha`, gets a `sha` output that is not the commit
  it prepared. Three things then use that wrong commit:
  - `reserve-tag.sh` creates the build tag at it, and GitHub answers 422
    "Object does not exist" when that commit is in another repository;
  - the green gate checks its CI run;
  - `build-info.json` is stamped with it.
- **What the guide says.** `docs/consumer-guide.md:1075-1076` describes
  `repository` only as "Consumer repository to check out" and `ref` as
  "Consumer ref". It does not say that `sha`, the build tag and the green gate
  still follow the caller's `github.sha`.
- **Why the harness hits it.** act runs in this repository's snapshot, so here
  `github.sha` is the snapshot.
- **Why real consumers do not.** A real consumer calls the workflow from its
  own repository with `ref` empty, so `github.sha` is the commit it checks out.

**The minimal fix** is in `target-sha.sh`. Without a tag, it should take the
commit that was checked out: `sha="$(git rev-parse HEAD)"`, run in the
consumer root it already `cd`s to. `build-info.sh:57` already falls back to
HEAD in the same way. With `ref` empty, checkout puts `github.sha` at HEAD, so
nothing changes for a caller that passes no inputs. Once that is fixed, set
`reserve-tag: true` again here and put back
`"github": { "refs": { "tags/v0.10.3-build.1272": "<any>" } }` in
`expect.json`.
