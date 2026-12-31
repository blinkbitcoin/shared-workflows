/* What `story-contract --help` says. */

export const USAGE = `Usage: story-contract import --config <path> [--ref <ref>] [--check] [--skip-unavailable]
       story-contract verify --config <path>
       story-contract compile --config <path> [--check] [--strict] [--area <area>] [--id <id>]
       story-contract report --config <path> [--check]
       story-contract run --config <path> [--runtime [--dry-run] [--llm …]] [--device <serial>]
                          [--area <area>] [--id <id>] [--coverage]
       story-contract run --config <path> --web [--shots] [--workers <n>]
                          [--area <area>] [--id <id>]
       story-contract run --config <path> --jest [--phone android|ios] [--workers <n>] [--cache <dir>]
                          [--record | --affected <record>] [--area <area>] [--id <id>]
       every run also takes [--smoke] [--without <requirement>]… [--shard <n>/<total>]
                          [--reports <directory>]
       story-contract propose --config <path> --llm [--mode steps|classify] [--top <n>]
                              [--order unlock|frequency] [--area <area>] [--dry-run]
                              [--provider <name>] [--max-cost <usd>] [--max-requests <n>]
       story-contract accept --config <path> <proposal file>
       story-contract refresh --config <path> [--ref <ref>] [--skip-unavailable] [--llm …]
       story-contract fixtures --config <path> [--port <port>] [--coverage]
       story-contract coverage --config <path>
       story-contract backgrounds --config <path> [--area <area>] [--id <id>]

  import              Import the stories from their source into the config's output directory.
  verify              Check the imported stories against their own index.json, offline.
  compile             Resolve every scenario and write its flow; delete flows no longer compiled.
  report              Write the status and pending-step reports.
  run                 Run the ready variants on a device through Maestro (contract.run), the
                      committed flows or, with --runtime, ones emitted afresh into a scratch
                      directory (--dry-run stops there). Device-only variants run when a
                      physical device is attached and are skipped loudly otherwise. Writes
                      <reports>/run.json; any red fails. With --runtime --llm, a scenario the
                      step library leaves pending may be planned by the LLM, unreviewed.
                      With --web, play them in a browser instead, on the app's web build
                      (contract.web), and write <reports>/run-web.json. With --jest, run the
                      generated tests in the app's Jest (contract.jest), as an Android phone
                      and then as an iPhone, and write <reports>/run-jest.json.
  propose             Ask an LLM for step definitions and overrides for the pending patterns
                      that complete the most scenarios, checked and written to proposed/ for
                      review; with --mode classify, for the namespaces of the scenarios
                      nothing classifies.
  accept              Move a reviewed proposal into the step library or overrides, then compile.
  refresh             When new stories arrive: import, verify, classify and compile, report,
                      then write refresh.md (what changed, what needs review, what no rule
                      classifies); nothing when upstream has not changed. With --llm, also
                      propose namespaces and steps for the added and changed scenarios.
  fixtures            Serve the consumer's fixtures (contract.fixtures) to the flows that run
                      them, on the loopback, until stopped; with --coverage, also collect
                      the coverage the app sends (contract.coverage), cleared first.
  coverage            Merge the coverage a run collected into reports, overall and by story,
                      and write e2e-gaps.md: what no story reaches, with the verdicts on it.
  backgrounds         Draft the Background each story in one namespace lacks
                      (contract.background.givens), into its area file at the imported
                      commit, for upstream; write backgrounds.md, what it would unblock.
  --config <path>     The consumer's config module (story-contract.config.mts).
  --ref <ref>         A branch, tag or sha to import instead of the config's ref.
  --check             Re-derive everything and fail on any difference; writes nothing.
                      For import without --ref, against the commit source.json pins.
  --skip-unavailable  Skip with a warning, instead of failing, when the source cannot be reached.
  --strict            Fail when any scenario is pending.
  --area <area>       Only the stories of one area.
  --id <id>           Only one story.
  --runtime           Runtime mode: nothing is written to the repository.
  --dry-run           run: resolve and emit, but do not execute. propose: plan the batches and
                      estimate them, but send nothing.
  --llm               Use the LLM (also STORY_CONTRACT_LLM=1); off by default, never in compile.
  --provider <name>   auto (the default: the first signed-in subscription CLI, the API last),
                      or one of claude, codex, agy, gemini, kimi, grok, anthropic-api.
  --mode <mode>       steps (the default) or classify (the namespaces of unclassified scenarios).
  --top <n>           Propose for the first n pending patterns (default 20), or classify the
                      first n unclassified scenarios (default all).
  --order <order>     unlock (the default: the patterns that would complete the most
                      scenarios first) or frequency (the most frequent first).
  --max-cost <usd>    Pay-per-token ceiling for the run (default 2).
  --max-requests <n>  Requests a run may make, cached answers aside (default 10).
  --device <serial>   run: the device to run on (default ANDROID_SERIAL, else Maestro's pick).
  --coverage          fixtures: collect the app's coverage. run: have each flow say which
                      story it is, so its coverage counts for that story (STORY_COVERAGE=1).
  --web               run: play the stories in a browser, on the app's web build.
  --shots             run --web: keep a picture of every screen a story checks, under
                      <reports>/web-shots.
  --workers <n>       run --web, --jest: how many stories play at once (default
                      contract.web.workers, or what Jest picks for the computer).
  --jest              run: the generated story tests, in the app's Jest.
  --phone <phone>     run --jest: only as one phone, android or ios (default both).
  --cache <dir>       run --jest: where Jest keeps the code it compiled, to use again in a
                      later run (default where Jest does).
  --record            run --jest: also write <reports>/files-run.json, which of the app's
                      files each story ran, at this commit.
  --affected <record> run --jest: only the stories that what changed since such a record can
                      affect, and the smoke set; every story when it cannot tell.
  --smoke             run: only the stories of contract.smoke.
  --without <need>    run: leave out the stories that need this, such as credentials:payments;
                      may be given more than once.
  --shard <n>/<total> run: only part n of the stories, to split a run between machines.
  --reports <dir>     run: where its report and artifacts go (default contract.reports).
  --port <port>       fixtures: the port to listen on (default 4010, what the fixture script
                      calls when the flow is given no STORY_FIXTURES_URL; 0 picks a free one).
  -h, --help          Show this help.`;
