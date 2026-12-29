# @blinkbitcoin/story-contract

User stories as an executable contract. The library imports a product's user stories as
Gherkin, resolves each scenario to a platform-neutral plan through the consumer's step
library, and emits it as an end-to-end flow (Maestro) and, when the app asks for it, as a Jest
test that runs on a virtual phone. It runs the flows and reports which stories pass and which
app code no story reaches.

It is a package of its own, with its own lockfile, lint, type check and tests, which an app
installs as a development dependency. Nothing here imports app code.

## Status

| Phase                                                        | State |
| ------------------------------------------------------------ | ----- |
| 1. Skeleton, domain, ports, `import` and `verify`            | done  |
| 2. Step resolver, Maestro emitter, compile and runtime modes | done  |
| 3. Fixtures against the local backend                        | done  |
| 4. Run loop on an emulator                                   | done  |
| 5. End-to-end JS coverage and the gap report                 | done  |
| 6. LLM-assisted proposer, behind a flag                      | done  |
| 7. Stories in the app's Jest, on a virtual phone             | done  |

## Use

The CLI needs Node 26 or later.

```sh
pnpm add --save-dev @blinkbitcoin/story-contract
CONFIG=user-stories/story-contract.config.mts
pnpm story-contract import --config $CONFIG [--check]     # the stories, from their source
pnpm story-contract verify --config $CONFIG                # the imported tree, offline
pnpm story-contract compile --config $CONFIG [--check]     # resolve and write the flows
pnpm story-contract report --config $CONFIG                # status and pending-step reports
pnpm story-contract run --config $CONFIG --runtime --dry-run  # runtime mode, emit only
pnpm story-contract propose --config $CONFIG --llm [--dry-run] # LLM proposals, for review
pnpm story-contract propose --config $CONFIG --llm --mode classify  # namespaces, for review
pnpm story-contract accept --config $CONFIG <proposal file>    # move one in, then compile
pnpm story-contract refresh --config $CONFIG [--llm]          # new stories: import … report
pnpm story-contract fixtures --config $CONFIG [--coverage]     # the fixture service
pnpm story-contract run --config $CONFIG [--coverage]          # the ready flows on a device
pnpm story-contract run --config $CONFIG --web                 # the same, in a browser
pnpm story-contract coverage --config $CONFIG                  # E2E coverage and its gaps
```

`import` reads the source with plain git over HTTPS, with the `gh` CLI as git's credential
helper only: `gh auth status` must pass, the account needs read access to the story
repository, and `git-lfs` must be installed for the screenshots. No GitHub API is called.
`propose` (and `run --runtime --llm`) asks an LLM, through a signed-in subscription CLI or, as a last
resort, the pay-per-token API ([docs/llm.md](docs/llm.md)). `backgrounds` reads the source too; everything else is offline. The consumer writes its step
library with the DSL (`@blinkbitcoin/story-contract/dsl`) and tests it with the helpers in
`@blinkbitcoin/story-contract/testing`; see
[docs/steps.md](docs/steps.md). `verify` is offline: it checks the
imported tree against its own index, and is what the app's `make ci` runs. See
[docs/cli.md](docs/cli.md), including "Adopting in CI".

## Develop

In this repository, in `packages/story-contract`. The CLI and the package's exports run the
committed `dist/`, so run `pnpm build` after changing `src/`.

| Script           | What it runs                                                     |
| ---------------- | ---------------------------------------------------------------- |
| `pnpm test:jest` | the virtual phone, its driver and the web page, in Jest, at 100% |
| `pnpm test`      | unit and end-to-end tests, failing under 100% coverage of `src/` |
| `pnpm test:unit` | `test/unit` only                                                 |
| `pnpm test:e2e`  | `test/e2e`: the real CLI over fixture stories, with a fake `git` |
| `pnpm lint`      | Biome (format, lint, imports), then oxlint (complexity and size) |
| `pnpm typecheck` | `tsc` with `erasableSyntaxOnly`, so Node can strip every file    |
| `pnpm check`     | all of the above; `make test-story-contract` runs it             |
| `pnpm build`     | `dist/`, compiled from `src/`; commit it with the change         |

`dist/` is committed, so that an app can install the package from a commit of this repository:
nothing builds it there, and Node runs no TypeScript under `node_modules`. `pnpm test` builds
the package again and fails when `dist/` is anything else, and `.gitattributes` marks it as
generated, so GitHub folds it in a pull request.

Parser goldens live in `test/fixtures/golden` and the compiled-flow goldens in
`test/fixtures/golden-flows`; `UPDATE_GOLDEN=1 pnpm test` rewrites both for review. The
end-to-end tests run the CLI over `test/fixtures/stories` with the fixture step library and
app strings in `test/fixtures/contract`.

## Docs

- [Architecture](docs/architecture.md): layers, ports and adapters, the rules lint enforces
- [CLI](docs/cli.md): commands, the consumer config, what an import and a compile write
- [Writing steps](docs/steps.md): the step DSL, the app map and `navigateTo`, requirements,
  overrides, testing a library
- [Namespaces](docs/namespaces.md): scenarios split by account kind (or any state the stories
  do not tag), classified into a set of kinds by rules and a reviewed overlay, and run as one
  variant per kind
- [When new stories arrive](docs/runbook.md): `refresh`, `refresh.md`, and reviewing what
  went stale
- [Fixtures](docs/fixtures.md): the state a flow starts in, the fixture service and script
- [E2E coverage](docs/coverage.md): what the stories reach, by story, and the gap report
- [Stories in Jest](docs/jest.md): the virtual phone, its setup in an app, network faults
- [Stories in a browser](docs/web.md): `run --web`, on a web build of the app
- [The app's web build](docs/web-app.md): its settings, and what stands in for the phone
- [Modes](docs/modes.md): compile-time and runtime execution
- [The LLM proposer](docs/llm.md): providers and their detection, checks, cost control
- [Authoring an adapter](docs/adapters.md)
- [Roadmap](docs/roadmap.md), including design (SVG/Figma) selectors
