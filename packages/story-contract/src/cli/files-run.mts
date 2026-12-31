import type { FilesRun } from '../domain/affected.mts';
import { fail } from '../domain/errors.mts';
import { recordJson } from '../domain/files-record.mts';
import { toBytes, toText } from '../domain/text.mts';
import type { Runtime } from './runtime.mts';

/*
 * `run --jest --record`: each story that passes leaves a file that says which of the app's
 * files it ran (src/jest/files-run.ts); together they are <reports>/files-run.json, by which
 * a later `--affected` picks a change's stories.
 */

export const RECORD_FILE = 'files-run.json';
/** Tells the Jest configuration and the stories to note the files, and where. */
export const FILES_RUN_ENV = 'STORY_FILES_RUN';

/** What a story came to on one phone, by the test that is its. */
type Came = { readonly name: string; readonly file: string; readonly status: string };

/** The app's files each test ran, by the test's path, on every phone it ran as. */
export const filesRunIn = async (
  { fs }: Runtime,
  directory: string,
): Promise<ReadonlyMap<string, ReadonlySet<string>>> => {
  const ran = new Map<string, Set<string>>();
  for (const name of await fs.list(directory)) {
    const note = JSON.parse(toText((await fs.read(`${directory}/${name}`)) as Uint8Array)) as {
      readonly test: string;
      readonly files: readonly string[];
    };
    const files = ran.get(note.test) ?? new Set();
    for (const file of note.files) files.add(file);
    ran.set(note.test, files);
  }
  return ran;
};

/**
 * Each story's files. One that was red on a phone stopped where it failed: nothing is known of
 * the rest of it, so it is left out, and a later run takes it whatever changed.
 */
const runOf = (rows: readonly Came[], ran: ReadonlyMap<string, ReadonlySet<string>>): FilesRun => {
  const red = new Set(rows.filter(({ status }) => status === 'red').map(({ name }) => name));
  return Object.fromEntries(
    rows
      .filter(({ name }) => !red.has(name))
      .map(({ name, file }) => [name, [...(ran.get(file) ?? [])].toSorted()]),
  );
};

export const writeRecord = async (
  runtime: Runtime,
  reports: string,
  { rows, ran }: { rows: readonly Came[]; ran: ReadonlyMap<string, ReadonlySet<string>> },
): Promise<void> => {
  const head = await runtime.runner.run('git', ['rev-parse', 'HEAD'], { cwd: runtime.cwd });
  if (head.code !== 0) fail('config', 'run --record needs the commit, and git names none');
  const record = { commit: head.stdout.trim(), run: runOf(rows, ran) };
  await runtime.fs.write(`${reports}/${RECORD_FILE}`, toBytes(recordJson(record)));
};
