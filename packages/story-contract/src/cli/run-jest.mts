import { type JestVerdict, jestVerdicts } from '../adapters/jest-results.mts';
import { fail } from '../domain/errors.mts';
import { variantName } from '../domain/flows.mts';
import type { JestConfig } from '../domain/jest-config.mts';
import type { ScenarioOutcome } from '../domain/outcome.mts';
import { heldOf } from '../domain/run.mts';
import { toBytes, toText } from '../domain/text.mts';
import { type CliArgs, PHONES, type StoryPhone } from './args.mts';
import type { Running } from './contract-commands.mts';
import { FILES_RUN_ENV, filesRunIn, RECORD_FILE, writeRecord } from './files-run.mts';
import type { Runtime } from './runtime.mts';
import { emittedTests, isSerialTest } from './story-tests.mts';

/*
 * `run --jest`: the generated story tests (contract.jest), in the app's own Jest, as each
 * phone in turn. The committed tests run, refused when they are not what compile writes. The
 * stories that hold what there is one of run after the rest, one at a time. Nothing runs
 * twice: any red fails the command, and so does a Jest that fails with no story red.
 */

export const JEST_RUN_FILE = 'run-jest.json';

type StoryTest = { readonly outcome: ScenarioOutcome; readonly file: string };
type Row = JestVerdict & StoryTest & { readonly phone: StoryPhone };
type Setup = {
  readonly jest: JestConfig;
  readonly config: string;
  readonly workers: number | null;
  /** Where Jest keeps what it compiled; null: where it does by itself. */
  readonly cache: string | null;
  /** Where each story notes the files it ran; null: it does not. */
  readonly notes: string | null;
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
  const testOf = emittedTests(contract, jest, every);
  const tests: StoryTest[] = [];
  for (const outcome of outcomes) {
    if (outcome.plan === null) continue;
    const { file, text } = testOf(outcome.plan);
    const bytes = await runtime.fs.read(file);
    if (bytes === null || toText(bytes) !== text)
      fail('drift', `${file} is not what compile writes: run compile first`);
    tests.push({ outcome, file });
  }
  return tests;
};

const isSerial = ({ file }: StoryTest): boolean => isSerialTest(file);

/** One Jest run, and the verdict of each file it reported on. */
const jestRun = async (
  runtime: Runtime,
  { jest, config, cache, notes }: Setup,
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
        ...(cache === null ? [] : ['--cacheDirectory', cache]),
        ...how,
        '--json',
        '--outputFile',
        report,
        '--runTestsByPath',
        ...tests.map(({ file }) => file),
      ],
      {
        cwd: runtime.cwd,
        echo: true,
        ...(notes === null ? {} : { env: { [FILES_RUN_ENV]: notes } }),
      },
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
    file,
    phone,
    ...(together.verdicts.get(file) ?? alone.verdicts.get(file) ?? NOTHING),
  }));
  return { rows, broken: checkJest(phone, [together, alone], rows) };
};

const runJson = (rows: readonly Row[], { outcomes, leftOut, picked }: Running): string =>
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
      ...(picked === null ? {} : { affected: picked }),
    },
    null,
    2,
  )}\n`;

const total = (rows: readonly Row[], status: Row['status']): number =>
  rows.filter((row) => row.status === status).length;

/** The Jest section, with the configuration a run needs. */
const setupOf = ({ contract }: Running, { workers, cache }: CliArgs): Omit<Setup, 'notes'> => {
  const jest = contract.jest ?? fail('config', 'run --jest needs a contract.jest section');
  const config = jest.config ?? fail('config', 'run --jest needs contract.jest.config');
  return { jest, config, workers, cache };
};

/** What came of the run, for a person: each red, then the totals. */
const report = (rows: readonly Row[], { logger }: Runtime): void => {
  for (const { outcome, phone, reason } of rows.filter(({ status }) => status === 'red'))
    logger.error(`red: ${variantName(outcome)} (${phone}): ${reason}`);
  logger.info(
    `${total(rows, 'green')} green, ${total(rows, 'red')} red, ${total(rows, 'skipped')} skipped`,
  );
};

/** Every story as each phone the run takes, and what Jest itself failed for. */
const onPhones = async (
  runtime: Runtime,
  setup: Setup,
  {
    phones,
    tests,
  }: { readonly phones: readonly StoryPhone[]; readonly tests: readonly StoryTest[] },
): Promise<{ rows: Row[]; broken: string[] }> => {
  const rows: Row[] = [];
  const broken: string[] = [];
  for (const phone of phones) {
    runtime.logger.info(`running ${tests.length} stories in Jest, as ${phone}`);
    const came = await onPhone(runtime, setup, { phone, tests });
    rows.push(...came.rows);
    if (came.broken !== null) broken.push(came.broken);
  }
  return { rows, broken };
};

/** With `--record`, also what each story ran; the notes are scratch, and go. */
const recorded = async (
  { record }: CliArgs,
  runtime: Runtime,
  {
    reports,
    play,
  }: { reports: string; play: (notes: string | null) => ReturnType<typeof onPhones> },
): ReturnType<typeof onPhones> => {
  if (!record) return play(null);
  const notes = await runtime.fs.makeTempDir('story-contract-files-');
  try {
    const came = await play(notes);
    const rows = came.rows.map((row) => ({ ...row, name: variantName(row.outcome) }));
    await writeRecord(runtime, reports, { rows, ran: await filesRunIn(runtime, notes) });
    return came;
  } finally {
    await runtime.fs.removeTempDir(notes);
  }
};

export const executeJestRun = async (
  args: CliArgs,
  runtime: Runtime,
  running: Running,
): Promise<void> => {
  const setup = setupOf(running, args);
  const { reports } = running.contract;
  const file = `${reports}/${JEST_RUN_FILE}`;
  // A run that does not get to its end leaves no report, rather than the last one's.
  await runtime.fs.remove(file);
  await runtime.fs.remove(`${reports}/${RECORD_FILE}`);
  const tests = await committedTests(runtime, running, setup.jest);
  const phones = args.phone === null ? PHONES : [args.phone];
  const { rows, broken } = await recorded(args, runtime, {
    reports,
    play: (notes) => onPhones(runtime, { ...setup, notes }, { phones, tests }),
  });
  report(rows, runtime);
  await runtime.fs.write(file, toBytes(runJson(rows, running)));
  const red = total(rows, 'red');
  if (red > 0) fail('red', `${red} stories red (${file})`);
  if (broken.length > 0) fail('runner', broken.join('; '));
};
