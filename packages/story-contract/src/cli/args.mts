import { parseArgs } from 'node:util';
import { fail } from '../domain/errors.mts';
import { PATTERN_ORDERS, type PatternOrder } from '../domain/proposal-batches.mts';
import type { Shard } from '../domain/run-selection.mts';
import { USAGE } from './usage.mts';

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
  /** run --jest: where Jest keeps what it compiled; where Jest itself does, when unset. */
  readonly cache: string | null;
  /** run --jest: note which files each story runs, in <reports>/files-run.json. */
  readonly record: boolean;
  /** run --jest: such a record, to run only the stories changed since then. */
  readonly affected: string | null;
  /** run: the smoke set alone (contract.smoke). */
  readonly smoke: boolean;
  /** run: requirements whose stories are left out. */
  readonly without: readonly string[];
  /** run: one part of the stories, for a run split between machines. */
  readonly shard: Shard | null;
  /** run: where its report and artifacts go, in place of contract.reports. */
  readonly reports: string | null;
};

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
  cache: { type: 'string' },
  record: { type: 'boolean', default: false },
  affected: { type: 'string' },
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
  cache: values.cache ?? null,
  record: values.record,
  affected: values.affected ?? null,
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
