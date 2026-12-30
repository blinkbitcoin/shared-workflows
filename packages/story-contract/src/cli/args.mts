import { parseArgs } from 'node:util';
import { fail } from '../domain/errors.mts';
import { PATTERN_ORDERS, type PatternOrder } from '../domain/proposal-batches.mts';
import type { Shard } from '../domain/run-selection.mts';

/** What propose asks the LLM for. */
export const PROPOSE_MODES = ['steps', 'classify'] as const;

export type ProposeMode = (typeof PROPOSE_MODES)[number];

/** The phones a Jest story runs as. */
export const PHONES = ['android', 'ios'] as const;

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

export const USAGE = `Usage: story-contract import --config <path> [--ref <ref>] [--check] [--skip-unavailable]
       story-contract verify --config <path>
       story-contract compile --config <path> [--check] [--strict] [--area <area>] [--id <id>]
       story-contract report --config <path> [--check]
       story-contract run --config <path> [--runtime [--dry-run] [--llm …]] [--device <serial>]
                          [--area <area>] [--id <id>] [--coverage]
       story-contract run --config <path> --web [--shots] [--workers <n>]
                          [--area <area>] [--id <id>]
       story-contract run --config <path> --jest [--phone android|ios] [--workers <n>]
                          [--area <area>] [--id <id>]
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
  --smoke             run: only the stories of contract.smoke.
  --without <need>    run: leave out the stories that need this, such as credentials:payments;
                      may be given more than once.
  --shard <n>/<total> run: only part n of the stories, to split a run between machines.
  --reports <dir>     run: where its report and artifacts go (default contract.reports).
  --port <port>       fixtures: the port to listen on (default 4010, what the fixture script
                      calls when the flow is given no STORY_FIXTURES_URL; 0 picks a free one).
  -h, --help          Show this help.`;

const OPTIONS = {
  config: { type: 'string' },
  ref: { type: 'string' },
  check: { type: 'boolean', default: false },
  'skip-unavailable': { type: 'boolean', default: false },
  strict: { type: 'boolean', default: false },
  area: { type: 'string' },
  id: { type: 'string' },
  runtime: { type: 'boolean', default: false },
  'dry-run': { type: 'boolean', default: false },
  llm: { type: 'boolean', default: false },
  provider: { type: 'string' },
  top: { type: 'string' },
  order: { type: 'string', default: 'unlock' },
  mode: { type: 'string', default: 'steps' },
  'max-cost': { type: 'string' },
  'max-requests': { type: 'string' },
  port: { type: 'string', default: '4010' },
  device: { type: 'string' },
  coverage: { type: 'boolean', default: false },
  web: { type: 'boolean', default: false },
  shots: { type: 'boolean', default: false },
  workers: { type: 'string' },
  jest: { type: 'boolean', default: false },
  phone: { type: 'string' },
  smoke: { type: 'boolean', default: false },
  without: { type: 'string', multiple: true },
  shard: { type: 'string' },
  reports: { type: 'string' },
  help: { type: 'boolean', short: 'h', default: false },
} as const;

const parse = (argv: readonly string[]) => {
  try {
    return parseArgs({ args: [...argv], options: OPTIONS, allowPositionals: true, strict: true });
  } catch (error) {
    return fail('usage', `${(error as Error).message}\n\n${USAGE}`);
  }
};

/** A positive number, or null when the option is not given. */
const positive = (value: string | undefined, option: string): number | null => {
  if (value === undefined) return null;
  const number = Number(value);
  return number > 0 ? number : fail('usage', `--${option} takes a positive number, not "${value}"`);
};

/** A whole number from 1, or null when the option is not given. */
const whole = (value: string | undefined, option: string): number | null => {
  const number = positive(value, option);
  return number === null || Number.isInteger(number)
    ? number
    : fail('usage', `--${option} takes a whole number, not "${value}"`);
};

/** A TCP port; 0 picks a free one. */
const portOf = (value: string): number => {
  const port = Number(value);
  return Number.isInteger(port) && port >= 0 && port <= 65_535
    ? port
    : fail('usage', `--port takes a port number, not "${value}"`);
};

/** The option's value when it is one of the choices; a usage error otherwise. */
const oneOf = <Choice extends string>(
  choices: readonly Choice[],
  option: string,
  value: string,
): Choice =>
  (choices as readonly string[]).includes(value)
    ? (value as Choice)
    : fail('usage', `--${option} takes ${choices.join(' or ')}, not "${value}"`);

/** `2/4`, the second of four parts, or null when the option is not given. */
const shardOf = (value: string | undefined): Shard | null => {
  if (value === undefined) return null;
  const [, index = 0, total = 0] = (/^(\d+)\/(\d+)$/.exec(value) ?? []).map(Number);
  return index >= 1 && index <= total
    ? { index, total }
    : fail('usage', `--shard takes a part and how many there are, as 2/4, not "${value}"`);
};

/** Commands that take one operand after their name. */
const OPERANDS: ReadonlySet<string> = new Set(['accept']);

const operandOf = (positionals: readonly string[]): string | null => {
  const [command, operand, ...rest] = positionals;
  const allowed = OPERANDS.has(command ?? '') ? 1 : 0;
  if (rest.length > 0 || (operand !== undefined && allowed === 0))
    fail('usage', `one command at a time, not "${positionals.join(' ')}"\n\n${USAGE}`);
  return operand ?? null;
};

/** What a run takes, and the Jest one runs as. */
const runTakes = (values: ReturnType<typeof parse>['values']) => ({
  jest: values.jest,
  phone: values.phone === undefined ? null : oneOf(PHONES, 'phone', values.phone),
  smoke: values.smoke,
  without: values.without ?? [],
  shard: shardOf(values.shard),
  reports: values.reports ?? null,
});

export const parseCliArgs = (argv: readonly string[]): CliArgs => {
  const { values, positionals } = parse(argv);
  const target = operandOf(positionals);
  return {
    command: positionals[0] ?? null,
    config: values.config ?? null,
    ref: values.ref ?? null,
    check: values.check,
    skipUnavailable: values['skip-unavailable'],
    strict: values.strict,
    area: values.area ?? null,
    id: values.id ?? null,
    runtime: values.runtime,
    dryRun: values['dry-run'],
    help: values.help,
    llm: values.llm,
    provider: values.provider ?? null,
    top: positive(values.top, 'top'),
    order: oneOf(PATTERN_ORDERS, 'order', values.order),
    mode: oneOf(PROPOSE_MODES, 'mode', values.mode),
    maxCost: positive(values['max-cost'], 'max-cost'),
    maxRequests: positive(values['max-requests'], 'max-requests'),
    target,
    port: portOf(values.port),
    device: values.device ?? null,
    coverage: values.coverage,
    web: values.web,
    shots: values.shots,
    workers: whole(values.workers, 'workers'),
    ...runTakes(values),
  };
};
