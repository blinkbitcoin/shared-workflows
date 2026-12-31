#!/usr/bin/env node
// Puts together what each machine of a recorded run (STORIES_SIZE=record) noted of which files
// its stories ran, as the one record a pull request's run picks its stories by
// (story-contract run --jest --affected).
//
// In:  STORIES_RESULTS   directory of the downloaded results, one directory per machine
//      STORIES_RECORD    the file to write; none is written when no machine left a note
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RECORD = 'files-run.json';
const PART = 'part.json';
const REPORT = 'run-jest.json';
/** test-stories.yml plays every story as both. */
const PHONES = ['android', 'ios'];

const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));

/** What each machine that got to its end left: its phone, its record and its report. */
const readMachines = (directory) =>
  readdirSync(directory, { recursive: true })
    .filter((file) => path.basename(file) === RECORD)
    .toSorted()
    .map((file) => path.join(directory, path.dirname(file)))
    // Its report is the last a machine writes, and says which of the recorded stories were red.
    .filter((at) => existsSync(path.join(at, REPORT)))
    .map((at) => ({
      phone: readJson(path.join(at, PART)).phone,
      record: readJson(path.join(at, RECORD)),
      report: readJson(path.join(at, REPORT)),
    }));

/** Several stories' lists as one list, which each story names by place. */
const shared = (lists) => {
  const all = [...new Set([...lists.values()].flatMap((own) => [...own]))].toSorted();
  const at = new Map(all.map((one, index) => [one, index]));
  const places = [...lists].map(([name, own]) => [name, [...own].map((one) => at.get(one))]);
  return { all, places: Object.fromEntries(places) };
};

/**
 * One record of them all: a story has the files it ran, and the texts it looked for, as either
 * phone. Only one that is recorded as both, and red as neither, is in it: of any other nothing
 * is known of a part, and a story that is not in the record always runs.
 */
export const together = (machines) => {
  const red = new Set(
    machines.flatMap(({ report }) =>
      report.variants.filter(({ status }) => status === 'red').map(({ id }) => id),
    ),
  );
  const as = (phone) =>
    new Set(
      machines
        .filter((one) => one.phone === phone)
        .flatMap(({ record }) => Object.keys(record.stories)),
    );
  const recorded = PHONES.map(as);
  const whole = (name) => !red.has(name) && recorded.every((names) => names.has(name));
  const gather = (all, places) => {
    const lists = new Map();
    for (const { record } of machines)
      for (const [name, own] of Object.entries(record[places]).filter(([name]) => whole(name)))
        lists.set(name, new Set([...(lists.get(name) ?? []), ...own.map((at) => record[all][at])]));
    return shared(lists);
  };
  const [files, texts] = [gather('files', 'stories'), gather('texts', 'lookedFor')];
  const { formatVersion, commit } = machines[0].record;
  return {
    formatVersion,
    commit,
    files: files.all,
    stories: files.places,
    texts: texts.all,
    lookedFor: texts.places,
  };
};

export const main = ({ STORIES_RESULTS: results, STORIES_RECORD: record }, io) => {
  const machines = readMachines(results);
  if (machines.length === 0) {
    io.write('::warning::no machine noted which files its stories ran, so the last record stays\n');
    return 0;
  }
  const whole = together(machines);
  mkdirSync(path.dirname(record), { recursive: true });
  writeFileSync(record, `${JSON.stringify(whole)}\n`);
  io.write(`${Object.keys(whole.stories).length} stories, ${whole.files.length} files\n`);
  return 0;
};

// Not import.meta.main: the job runs on the machine's own Node, and one that does not know it
// would do nothing here and pass.
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.env, process.stdout);
