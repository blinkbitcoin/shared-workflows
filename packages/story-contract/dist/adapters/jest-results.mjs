import { stripVTControlCharacters } from 'node:util';
import { fail } from '../domain/errors.mjs';
const STACK = /^\s+at .+(:\d+:\d+\)?|\(<anonymous>\)|\(native\))$/;
/** A failure without its colours and its stack: what went wrong, and at which step. */
const inWords = (message) => stripVTControlCharacters(message)
    .split('\n')
    .filter((line) => !STACK.test(line))
    .join('\n')
    .trim();
/** Why a skipped test is: its title ends in the reason, in brackets (src/jest/story.ts). */
const whySkipped = (title) => /\[(.*)\]$/s.exec(title)?.[1] ?? title;
const verdictOf = ({ message, assertionResults }) => {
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
export const jestVerdicts = (raw, file) => {
    const report = JSON.parse(raw);
    const results = report.testResults ?? fail('config', `${file} is not a report of Jest's`);
    return new Map(results.map((result) => [result.name, verdictOf(result)]));
};
