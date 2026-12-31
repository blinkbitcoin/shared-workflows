import path from 'node:path';
import { babelChangeReader } from '../adapters/babel-change-reader.mts';
import { type Affected, affectedStories } from '../domain/affected.mts';
import type { ContractConfig } from '../domain/contract-config.mts';
import { fail } from '../domain/errors.mts';
import { parseRecord } from '../domain/files-record.mts';
import { variantName } from '../domain/flows.mts';
import { scopeMatcher } from '../domain/glob.mts';
import type { ScenarioOutcome } from '../domain/outcome.mts';
import { textsOfTest } from '../domain/story-texts.mts';
import { toText } from '../domain/text.mts';
import type { CliArgs } from './args.mts';
import type { Runtime } from './runtime.mts';
import { changesSince } from './story-changes.mts';
import { emittedTests } from './story-tests.mts';

/*
 * `run --jest --affected <record>`: the stories that what changed since the recorded run can
 * affect. A record that is missing or of a commit git does not have leaves every story in.
 */

type Resolved = {
  readonly contract: ContractConfig;
  /** Where the imported stories are. */
  readonly outputDir: string;
  readonly outcomes: readonly ScenarioOutcome[];
};

/**
 * With `--affected`: how many stories there are to run, how many of them the change picks with
 * the smoke set, over all machines, and why it picks every one; null without.
 */
export type Picked = {
  readonly of: number;
  readonly picked: number;
  readonly why: string | null;
} | null;

const every = (why: string): Affected => ({ kind: 'every', why });

/** What `compile` makes the tests of, and beside them: a change to it is one to the tests. */
const compiledFrom = (cwd: string, { contract, outputDir }: Resolved): string[] => {
  const from = (at: string) => path.relative(cwd, at).split(path.sep).join('/');
  return [
    `${from(outputDir)}/**/*.feature`,
    `${from(outputDir)}/index.json`,
    `${from(contract.overrides)}/**`,
    `${from(contract.flows)}/**`,
    `${from(contract.reports)}/**`,
  ];
};

const affectedBy = async (
  runtime: Runtime,
  resolved: Resolved,
  file: string,
): Promise<Affected> => {
  const { contract, outcomes } = resolved;
  const jest = contract.jest ?? fail('config', 'run --jest needs a contract.jest section');
  const bytes = await runtime.fs.read(path.resolve(runtime.cwd, file));
  if (bytes === null) return every('there is no record yet of which files each story runs');
  const record = parseRecord(toText(bytes));
  if (record === null) return every('the record of which files each story runs cannot be read');
  const changes = await changesSince(runtime, record.commit);
  if (changes === null)
    return every(
      `what changed since the recorded run, of ${record.commit.slice(0, 9)}, is not known`,
    );
  const testOf = emittedTests(contract, jest, outcomes);
  const stories = outcomes.flatMap((outcome) => {
    if (outcome.plan === null) return [];
    const { file: test, text } = testOf(outcome.plan);
    const name = variantName(outcome);
    return [
      {
        name,
        test: path.relative(runtime.cwd, test).split(path.sep).join('/'),
        texts: [...textsOfTest(text), ...(record.texts[name] ?? [])],
      },
    ];
  });
  const ignore = [...jest.ignore, ...compiledFrom(runtime.cwd, resolved)];
  const isTexts = scopeMatcher({ include: jest.texts, exclude: [] });
  return affectedStories(changes, { stories, run: record.run, ignore }, (change) =>
    babelChangeReader.read(change, isTexts(change.path)),
  );
};

/** With `--affected`, the variants the change can affect and the smoke set; else no pick. */
export const pickedBy = async (
  { affected: record }: CliArgs,
  runtime: Runtime,
  resolved: Resolved,
): Promise<{ readonly affected: ReadonlySet<string> | null; readonly picked: Picked }> => {
  if (record === null) return { affected: null, picked: null };
  const { contract, outcomes } = resolved;
  const of = outcomes.filter(({ plan }) => plan !== null).length;
  const found = await affectedBy(runtime, resolved, record);
  if (found.kind === 'every') {
    runtime.logger.info(`every story runs: ${found.why}`);
    return { affected: null, picked: { of, picked: of, why: found.why } };
  }
  const smoke = new Set(contract.smoke ?? []);
  const always = outcomes.filter((one) => smoke.has(one.storyId) || smoke.has(variantName(one)));
  runtime.logger.info(`${found.names.size} of ${of} stories can be affected by the change`);
  const affected = new Set([...found.names, ...always.map(variantName)]);
  return { affected, picked: { of, picked: affected.size, why: null } };
};
