# Execution modes

The library runs scenarios in one of two modes over the same core, so the choice between them
can be made later without a rewrite. Both resolve each scenario to an `ExecutionPlan`
(`src/domain/ir.mts`) with `resolvePlans`: an ordered list of `Action`s on `Selector`s,
starting with a clean launch, plus the `Requirement`s that decide its status.

- **Compile-time.** `story-contract compile` emits the plans as Maestro flows into the flows
  directory, where they are committed and reviewed; `compile --check` fails when they drift
  from what the compiler produces, and the app's `make ci` runs it. Compiling never calls an
  LLM, and refuses `--llm`. `story-contract run` runs the committed flows on a device. With
  `contract.jest` it also emits the same plans as Jest tests, which the app's own Jest runs
  ([jest.md](jest.md)).
- **Runtime.** `story-contract run --runtime` resolves and emits into a scratch directory and
  runs them at once; nothing is committed. `--dry-run` stops after emitting and names the
  directory. With `--llm`, the chain's LLM slot plans what the step library leaves pending,
  for that run alone and unreviewed ([llm.md](llm.md)).

Both run on a device. `story-contract run --web` plays the same plans in a browser, from a
scratch directory ([web.md](web.md)).

Only the persistence and execution differ. The library's tests hold the two together: a unit
test asserts that runtime mode emits the very plans compile-time mode does, as the same
files, and the end-to-end test compares the dry run's directory with the compiled flows byte
for byte.
