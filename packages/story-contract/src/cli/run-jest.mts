import { type JestVerdict, jestVerdicts } from '../adapters/jest-results.mts';
import { fail } from '../domain/errors.mts';
import { flowStem, variantName } from '../domain/flows.mts';
import type { ExecutionPlan } from '../domain/ir.mts';
import type { JestConfig } from '../domain/jest-config.mts';
import type { ScenarioOutcome } from '../domain/outcome.mts';
import { heldOf } from '../domain/run.mts';
import { toBytes, toText } from '../domain/text.mts';
import { type CliArgs, PHONES, type StoryPhone } from './args.mts';
import { jestEmitter } from './compose.mts';
import type { Running } from './contract-commands.mts';
import type { Runtime } from './runtime.mts';

/*
 * `run --jest`: the generated story tests (contract.jest), in the app's own Jest, as each
 * phone in turn. The committed tests run, refused when they are not what compile writes. The
 * stories that hold what there is one of run after the rest, one at a time. Nothing runs
 * twice: any red fails the command, and so does a Jest that fails with no story red.
 */

export const JEST_RUN_FILE = 'run-jest.json';

type StoryTest = { readonly outcome: ScenarioOutcome; readonly file: string };
type Row = JestVerdict & { readonly outcome: ScenarioOutcome; readonly phone: StoryPhone };
type Setup = {
  readonly jest: JestConfig;
  readonly config: string;
  readonly workers: number | null;
};

/** What one Jest run came to: its exit code, and what it said of each file. */
type Ran = { readonly code: number; readonly verdicts: ReadonlyMap<string, JestVerdict> };

const NOTHING: JestVerdict = { status: 'red', reason: 'Jest reported nothing for this story' };

/** The committed test of each variant the run takes, checked against what compile writes. */
const committedTests = async (
  runtime: Runtime,
  { contract, outcomes, every }: Running,
  jest: JestConfig,
): Promise<StoryTest[]> => {
  const plans = every.flatMap(({ plan }) => (plan === null ? [] : [plan]));
  // Every scenario of a story is emitted, also when another machine runs it: what the
  // contract's lists say is of the story, and is checked against all of it.
  const emitted = new Map(
    jestEmitter(contract, jest)
      .emit(plans)
      .map((file) => [file.path, toText(file.bytes)]),
  );
  const testOf = async (plan: ExecutionPlan): Promise<string> => {
    const serial = `${flowStem(plan)}.serial.story.spec.tsx`;
    const name = emitted.has(serial) ? serial : `${flowStem(plan)}.story.spec.tsx`;
    const file = `${jest.stories}/${name}`;
    const bytes = await runtime.fs.read(file);
    return bytes !== null && toText(bytes) === emitted.get(name)
      ? file
      : fail('drift', `${file} is not what compile writes: run compile first`);
  };
  const tests: StoryTest[] = [];
  for (const outcome of outcomes)
    if (outcome.plan !== null) tests.push({ outcome, file: await testOf(outcome.plan) });
  return tests;
};

const isSerial = ({ file }: StoryTest): boolean => file.endsWith('.serial.story.spec.tsx');

/** One Jest run, and the verdict of each file it reported on. */
const jestRun = async (
  runtime: Runtime,
  { jest, config }: Setup,
  { phone, tests, how }: { phone: StoryPhone; tests: readonly StoryTest[]; how: readonly string[] },
): Promise<Ran> => {
  if (tests.length === 0) return { code: 0, verdicts: new Map() };
  const [command, ...args] = jest.command as [string, ...string[]];
  const directory = await runtime.fs.makeTempDir('story-contract-jest-');
  const report = `${directory}/report.json`;
  try {
    const { code } = await runtime.runner.run(
      command,
      [
        ...args,
        '--config',
        config,
        '--selectProjects',
        phone,
        ...how,
        '--json',
        '--outputFile',
        report,
        '--runTestsByPath',
        ...tests.map(({ file }) => file),
      ],
      { cwd: runtime.cwd, echo: true },
    );
    const bytes = await runtime.fs.read(report);
    return bytes === null
      ? fail('runner', `Jest left no report of the ${phone} stories: see what it said above`)
      : { code, verdicts: jestVerdicts(toText(bytes), report) };
  } finally {
    await runtime.fs.removeTempDir(directory);
  }
};

/** What Jest itself failed for, when no story was red: a coverage floor, an unhandled error. */
const checkJest = (phone: StoryPhone, ran: readonly Ran[], rows: readonly Row[]): string | null => {
  const code = ran.map((run) => run.code).find((of) => of !== 0);
  return code === undefined || rows.some(({ status }) => status === 'red')
    ? null
    : `Jest ended with ${code} as ${phone} though no story was red: see what it said above`;
};

/** A phone's stories: side by side, then those that must be alone. */
const onPhone = async (
  runtime: Runtime,
  running: Setup,
  { phone, tests }: { readonly phone: StoryPhone; readonly tests: readonly StoryTest[] },
): Promise<{ rows: Row[]; broken: string | null }> => {
  const { workers } = running;
  const together = await jestRun(runtime, running, {
    phone,
    tests: tests.filter((test) => !isSerial(test)),
    how: workers === null ? [] : ['--maxWorkers', String(workers)],
  });
  const alone = await jestRun(runtime, running, {
    phone,
    tests: tests.filter(isSerial),
    how: ['--runInBand'],
  });
  const rows = tests.map(({ outcome, file }) => ({
    outcome,
    phone,
    ...(together.verdicts.get(file) ?? alone.verdicts.get(file) ?? NOTHING),
  }));
  return { rows, broken: checkJest(phone, [together, alone], rows) };
};

const runJson = (rows: readonly Row[], { outcomes, leftOut }: Running): string =>
  `${JSON.stringify(
    {
      formatVersion: 1,
      variants: rows.map(({ outcome, phone, status, reason }) => ({
        id: variantName(outcome),
        storyId: outcome.storyId,
        scenario: outcome.scenario,
        phone,
        status,
        reason,
      })),
      held: heldOf(outcomes.filter(({ plan }) => plan === null)),
      leftOut,
    },
    null,
    2,
  )}\n`;

const total = (rows: readonly Row[], status: Row['status']): number =>
  rows.filter((row) => row.status === status).length;

/** The Jest section, with the configuration a run needs. */
const setupOf = ({ contract }: Running, { workers }: CliArgs): Setup => {
  const jest = contract.jest ?? fail('config', 'run --jest needs a contract.jest section');
  const config = jest.config ?? fail('config', 'run --jest needs contract.jest.config');
  return { jest, config, workers };
};

/** What came of the run, for a person: each red, then the totals. */
const report = (rows: readonly Row[], { logger }: Runtime): void => {
  for (const { outcome, phone, reason } of rows.filter(({ status }) => status === 'red'))
    logger.error(`red: ${variantName(outcome)} (${phone}): ${reason}`);
  logger.info(
    `${total(rows, 'green')} green, ${total(rows, 'red')} red, ${total(rows, 'skipped')} skipped`,
  );
};

export const executeJestRun = async (
  args: CliArgs,
  runtime: Runtime,
  running: Running,
): Promise<void> => {
  const setup = setupOf(running, args);
  const file = `${running.contract.reports}/${JEST_RUN_FILE}`;
  // A run that does not get to its end leaves no report, rather than the last one's.
  await runtime.fs.remove(file);
  const tests = await committedTests(runtime, running, setup.jest);
  const rows: Row[] = [];
  const broken: string[] = [];
  for (const phone of args.phone === null ? PHONES : [args.phone]) {
    runtime.logger.info(`running ${tests.length} stories in Jest, as ${phone}`);
    const came = await onPhone(runtime, setup, { phone, tests });
    rows.push(...came.rows);
    if (came.broken !== null) broken.push(came.broken);
  }
  report(rows, runtime);
  await runtime.fs.write(file, toBytes(runJson(rows, running)));
  const red = total(rows, 'red');
  if (red > 0) fail('red', `${red} stories red (${file})`);
  if (broken.length > 0) fail('runner', broken.join('; '));
};
