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

const verdictOf = ({ message, assertionResults }: FileResult): JestVerdict => {
  const red = assertionResults.find(({ status }) => status === 'failed');
  if (red !== undefined)
    return { status: 'red', reason: inWords((red.failureMessages ?? []).join('\n')) };
  if (assertionResults.some(({ status }) => status === 'passed'))
    return { status: 'green', reason: '' };
  const [first] = assertionResults;
  // No test in the file: it did not load, and Jest says why of the file.
  return first === undefined
    ? { status: 'red', reason: inWords(message) || 'Jest ran no test in this file' }
    : { status: 'skipped', reason: whySkipped(first.title) };
};

/** Each test file's verdict, by its absolute path. */
export const jestVerdicts = (raw: string, file: string): ReadonlyMap<string, JestVerdict> => {
  const report = JSON.parse(raw) as { readonly testResults?: readonly FileResult[] };
  const results = report.testResults ?? fail('config', `${file} is not a report of Jest's`);
  return new Map(results.map((result) => [result.name, verdictOf(result)]));
};
