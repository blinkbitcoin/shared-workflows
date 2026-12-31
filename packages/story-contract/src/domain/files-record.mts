import type { FilesRun } from './affected.mts';
import { type ConfigFields, configRecord } from './config.mts';

/*
 * The record of a full run (`run --jest --record`): the commit it ran and which of the app's
 * files each story ran. `run --jest --affected` picks a change's stories by it.
 */

export type FilesRecord = { readonly commit: string; readonly run: FilesRun };

const FORMAT = 1;

/** Each file is written once and the stories name it by its place: they share most of them. */
export const recordJson = ({ commit, run }: FilesRecord): string => {
  const files = [...new Set(Object.values(run).flat())].toSorted();
  const at = new Map(files.map((file, index) => [file, index]));
  const stories = Object.fromEntries(
    Object.entries(run).map(([name, ran]) => [name, ran.map((file) => at.get(file))]),
  );
  return `${JSON.stringify({ formatVersion: FORMAT, commit, files, stories })}\n`;
};

const listOf = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : []);

/** The record, or null when the text is none this version writes: then nothing is known. */
export const parseRecord = (raw: string): FilesRecord | null => {
  let fields: ConfigFields;
  let stories: ConfigFields;
  try {
    fields = configRecord(JSON.parse(raw), 'the record');
    stories = configRecord(fields.stories, 'its stories');
  } catch {
    return null;
  }
  const { formatVersion, commit } = fields;
  // Handed to git as it is, so nothing but a commit's own name will do.
  if (formatVersion !== FORMAT || !/^[0-9a-f]{40,64}$/.test(String(commit))) return null;
  const files = listOf(fields.files);
  const run = Object.entries(stories).map(([name, ran]) => [
    name,
    listOf(ran).map((index) => files[index as number]),
  ]);
  // One place that is none's, or a list that is none, and the record is not what was written.
  const isWhole =
    Object.values(stories).every(Array.isArray) &&
    run.every(([, ran]) => (ran as unknown[]).every((file) => typeof file === 'string'));
  return isWhole ? { commit: String(commit), run: Object.fromEntries(run) } : null;
};
