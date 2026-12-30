#!/usr/bin/env node
// Puts together what each machine of a recorded run (STORIES_SIZE=record) noted of which files
// its stories ran, as the one record a pull request's run picks its stories by
// (story-contract run --jest --affected).
//
// In:  STORIES_RESULTS   directory of the downloaded results, one directory per machine
//      STORIES_RECORD    the file to write; none is written when no machine left a note
import { mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RECORD = 'files-run.json';
const REPORT = 'run-jest.json';

const readAll = (directory, name) =>
  readdirSync(directory, { recursive: true })
    .filter((file) => path.basename(file) === name)
    .toSorted()
    .map((file) => JSON.parse(readFileSync(path.join(directory, file), 'utf8')));

/**
 * One record of them all: a story has the files it ran as either phone. One that was red as
 * either is left out, for nothing is known of what comes after the step it failed at.
 */
export const together = (records, reports) => {
  const red = new Set(
    reports.flatMap(({ variants }) =>
      variants.filter(({ status }) => status === 'red').map(({ id }) => id),
    ),
  );
  const ran = new Map();
  for (const { files, stories } of records)
    for (const [name, places] of Object.entries(stories))
      if (!red.has(name))
        ran.set(name, new Set([...(ran.get(name) ?? []), ...places.map((at) => files[at])]));
  const files = [...new Set([...ran.values()].flatMap((own) => [...own]))].toSorted();
  const at = new Map(files.map((file, index) => [file, index]));
  const { formatVersion, commit } = records[0];
  const stories = Object.fromEntries(
    [...ran].map(([name, own]) => [name, [...own].map((file) => at.get(file))]),
  );
  return { formatVersion, commit, files, stories };
};

export const main = ({ STORIES_RESULTS: results, STORIES_RECORD: record }, io) => {
  const records = readAll(results, RECORD);
  if (records.length === 0) {
    io.write('::warning::no machine noted which files its stories ran, so the last record stays\n');
    return 0;
  }
  const whole = together(records, readAll(results, REPORT));
  mkdirSync(path.dirname(record), { recursive: true });
  writeFileSync(record, `${JSON.stringify(whole)}\n`);
  io.write(`${Object.keys(whole.stories).length} stories, ${whole.files.length} files\n`);
  return 0;
};

// Not import.meta.main: the job runs on the machine's own Node, and one that does not know it
// would do nothing here and pass.
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.env, process.stdout);
