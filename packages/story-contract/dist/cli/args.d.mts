import { type PatternOrder } from '../domain/proposal-batches.mts';
import type { Shard } from '../domain/run-selection.mts';
/** What propose asks the LLM for. */
export declare const PROPOSE_MODES: readonly ['steps', 'classify'];
export type ProposeMode = (typeof PROPOSE_MODES)[number];
/** The phones a Jest story runs as. */
export declare const PHONES: readonly ['android', 'ios'];
export type StoryPhone = (typeof PHONES)[number];
export type CliArgs = {
    readonly command: string | null;
    readonly config: string | null;
    readonly ref: string | null;
    readonly check: boolean;
    readonly skipUnavailable: boolean;
    readonly strict: boolean;
    readonly area: string | null;
    readonly id: string | null;
    readonly runtime: boolean;
    readonly dryRun: boolean;
    readonly help: boolean;
    /** The LLM-assisted proposer and resolver, off unless asked for. */
    readonly llm: boolean;
    readonly provider: string | null;
    readonly top: number | null;
    /** The order propose takes the pending patterns in: `unlock` (default) or `frequency`. */
    readonly order: PatternOrder;
    /** What propose asks for: step definitions (`steps`, default) or namespaces (`classify`). */
    readonly mode: ProposeMode;
    readonly maxCost: number | null;
    readonly maxRequests: number | null;
    /** The file `accept` takes. */
    readonly target: string | null;
    /** The port `fixtures` listens on. */
    readonly port: number;
    /** The device `run` runs on; ANDROID_SERIAL, or the one Maestro picks, when unset. */
    readonly device: string | null;
    /** fixtures: collect the app's coverage; run: have the flows say which story they are. */
    readonly coverage: boolean;
    /** run: play the stories in a browser, on the app's web build (contract.web). */
    readonly web: boolean;
    /** run --web: keep a picture of every screen a story checks. */
    readonly shots: boolean;
    /** run --web, --jest: how many stories play at once; the config's or Jest's, when unset. */
    readonly workers: number | null;
    /** run: the generated story tests, in the app's Jest (contract.jest). */
    readonly jest: boolean;
    /** run --jest: the one phone to run as; both, one after the other, when unset. */
    readonly phone: StoryPhone | null;
    /** run: the smoke set alone (contract.smoke). */
    readonly smoke: boolean;
    /** run: requirements whose stories are left out. */
    readonly without: readonly string[];
    /** run: one part of the stories, for a run split between machines. */
    readonly shard: Shard | null;
    /** run: where its report and artifacts go, in place of contract.reports. */
    readonly reports: string | null;
};
export declare const USAGE = "Usage: story-contract import --config <path> [--ref <ref>] [--check] [--skip-unavailable]\n       story-contract verify --config <path>\n       story-contract compile --config <path> [--check] [--strict] [--area <area>] [--id <id>]\n       story-contract report --config <path> [--check]\n       story-contract run --config <path> [--runtime [--dry-run] [--llm \u2026]] [--device <serial>]\n                          [--area <area>] [--id <id>] [--coverage]\n       story-contract run --config <path> --web [--shots] [--workers <n>]\n                          [--area <area>] [--id <id>]\n       story-contract run --config <path> --jest [--phone android|ios] [--workers <n>]\n                          [--area <area>] [--id <id>]\n       every run also takes [--smoke] [--without <requirement>]\u2026 [--shard <n>/<total>]\n                          [--reports <directory>]\n       story-contract propose --config <path> --llm [--mode steps|classify] [--top <n>]\n                              [--order unlock|frequency] [--area <area>] [--dry-run]\n                              [--provider <name>] [--max-cost <usd>] [--max-requests <n>]\n       story-contract accept --config <path> <proposal file>\n       story-contract refresh --config <path> [--ref <ref>] [--skip-unavailable] [--llm \u2026]\n       story-contract fixtures --config <path> [--port <port>] [--coverage]\n       story-contract coverage --config <path>\n       story-contract backgrounds --config <path> [--area <area>] [--id <id>]\n\n  import              Import the stories from their source into the config's output directory.\n  verify              Check the imported stories against their own index.json, offline.\n  compile             Resolve every scenario and write its flow; delete flows no longer compiled.\n  report              Write the status and pending-step reports.\n  run                 Run the ready variants on a device through Maestro (contract.run), the\n                      committed flows or, with --runtime, ones emitted afresh into a scratch\n                      directory (--dry-run stops there). Device-only variants run when a\n                      physical device is attached and are skipped loudly otherwise. Writes\n                      <reports>/run.json; any red fails. With --runtime --llm, a scenario the\n                      step library leaves pending may be planned by the LLM, unreviewed.\n                      With --web, play them in a browser instead, on the app's web build\n                      (contract.web), and write <reports>/run-web.json. With --jest, run the\n                      generated tests in the app's Jest (contract.jest), as an Android phone\n                      and then as an iPhone, and write <reports>/run-jest.json.\n  propose             Ask an LLM for step definitions and overrides for the pending patterns\n                      that complete the most scenarios, checked and written to proposed/ for\n                      review; with --mode classify, for the namespaces of the scenarios\n                      nothing classifies.\n  accept              Move a reviewed proposal into the step library or overrides, then compile.\n  refresh             When new stories arrive: import, verify, classify and compile, report,\n                      then write refresh.md (what changed, what needs review, what no rule\n                      classifies); nothing when upstream has not changed. With --llm, also\n                      propose namespaces and steps for the added and changed scenarios.\n  fixtures            Serve the consumer's fixtures (contract.fixtures) to the flows that run\n                      them, on the loopback, until stopped; with --coverage, also collect\n                      the coverage the app sends (contract.coverage), cleared first.\n  coverage            Merge the coverage a run collected into reports, overall and by story,\n                      and write e2e-gaps.md: what no story reaches, with the verdicts on it.\n  backgrounds         Draft the Background each story in one namespace lacks\n                      (contract.background.givens), into its area file at the imported\n                      commit, for upstream; write backgrounds.md, what it would unblock.\n  --config <path>     The consumer's config module (story-contract.config.mts).\n  --ref <ref>         A branch, tag or sha to import instead of the config's ref.\n  --check             Re-derive everything and fail on any difference; writes nothing.\n                      For import without --ref, against the commit source.json pins.\n  --skip-unavailable  Skip with a warning, instead of failing, when the source cannot be reached.\n  --strict            Fail when any scenario is pending.\n  --area <area>       Only the stories of one area.\n  --id <id>           Only one story.\n  --runtime           Runtime mode: nothing is written to the repository.\n  --dry-run           run: resolve and emit, but do not execute. propose: plan the batches and\n                      estimate them, but send nothing.\n  --llm               Use the LLM (also STORY_CONTRACT_LLM=1); off by default, never in compile.\n  --provider <name>   auto (the default: the first signed-in subscription CLI, the API last),\n                      or one of claude, codex, agy, gemini, kimi, grok, anthropic-api.\n  --mode <mode>       steps (the default) or classify (the namespaces of unclassified scenarios).\n  --top <n>           Propose for the first n pending patterns (default 20), or classify the\n                      first n unclassified scenarios (default all).\n  --order <order>     unlock (the default: the patterns that would complete the most\n                      scenarios first) or frequency (the most frequent first).\n  --max-cost <usd>    Pay-per-token ceiling for the run (default 2).\n  --max-requests <n>  Requests a run may make, cached answers aside (default 10).\n  --device <serial>   run: the device to run on (default ANDROID_SERIAL, else Maestro's pick).\n  --coverage          fixtures: collect the app's coverage. run: have each flow say which\n                      story it is, so its coverage counts for that story (STORY_COVERAGE=1).\n  --web               run: play the stories in a browser, on the app's web build.\n  --shots             run --web: keep a picture of every screen a story checks, under\n                      <reports>/web-shots.\n  --workers <n>       run --web, --jest: how many stories play at once (default\n                      contract.web.workers, or what Jest picks for the computer).\n  --jest              run: the generated story tests, in the app's Jest.\n  --phone <phone>     run --jest: only as one phone, android or ios (default both).\n  --smoke             run: only the stories of contract.smoke.\n  --without <need>    run: leave out the stories that need this, such as credentials:payments;\n                      may be given more than once.\n  --shard <n>/<total> run: only part n of the stories, to split a run between machines.\n  --reports <dir>     run: where its report and artifacts go (default contract.reports).\n  --port <port>       fixtures: the port to listen on (default 4010, what the fixture script\n                      calls when the flow is given no STORY_FIXTURES_URL; 0 picks a free one).\n  -h, --help          Show this help.";
export declare const parseCliArgs: (argv: readonly string[]) => CliArgs;
