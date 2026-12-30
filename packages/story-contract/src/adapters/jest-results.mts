import { stripVTControlCharacters } from 'node:util';
import { fail } from '../domain/errors.mts';

/*
 * What Jest's own report (`--json`) says of the generated story tests, one test to a file:
 * green, red with the failure in words, or skipped with why.
 */

export type JestVerdict = {
  readonly status: 'green' | 'red' | 'skipped';
  readonly reason: string;
};

type Assertion = {
  readonly status: string;
  readonly title: string;
  readonly failureMessages: readonly string[] | null;
};

type FileResult = {
  readonly name: string;
  readonly status: string;
  readonly message: string;
  readonly assertionResults: readonly Assertion[];
};

const STACK = /^\s+at .+(:\d+:\d+\)?|\(<anonymous>\)|\(native\))$/;

/** A failure without its colours and its stack: what went wrong, and at which step. */
const inWords = (message: string): string =>
  stripVTControlCharacters(message)
    .split('\n')
    .filter((line) => !STACK.test(line))
    .join('\n')
    .trim();

/** Why a skipped test is: its title ends in the reason, in brackets (src/jest/story.ts). */
const whySkipped = (title: string): string => /\[(.*)\]$/s.exec(title)?.[1] ?? title;

/** What is wrong with a file, in words, or null when nothing is. */
const wrongWith = ({ status, message, assertionResults }: FileResult): string | null => {
  const red = assertionResults.find((test) => test.status === 'failed');
  if (red !== undefined) return inWords((red.failureMessages ?? []).join('\n'));
  // No test in the file: it did not load, and Jest says why of the file.
  if (assertionResults.length === 0) return inWords(message) || 'Jest ran no test in this file';
  // The story passed and what is around it did not: an `afterAll`, or an error thrown late.
  return status === 'failed' ? inWords(message) || 'Jest failed this file, not its story' : null;
};

const verdictOf = (file: FileResult): JestVerdict => {
  const wrong = wrongWith(file);
  if (wrong !== null) return { status: 'red', reason: wrong };
  if (file.assertionResults.some(({ status }) => status === 'passed'))
    return { status: 'green', reason: '' };
  return { status: 'skipped', reason: whySkipped((file.assertionResults[0] as Assertion).title) };
};

/** Each test file's verdict, by its absolute path. */
export const jestVerdicts = (raw: string, file: string): ReadonlyMap<string, JestVerdict> => {
  const report = JSON.parse(raw) as { readonly testResults?: readonly FileResult[] };
  const results = report.testResults ?? fail('config', `${file} is not a report of Jest's`);
  return new Map(results.map((result) => [result.name, verdictOf(result)]));
};
