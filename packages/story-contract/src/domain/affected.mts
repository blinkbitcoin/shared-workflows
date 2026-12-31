import { scopeMatcher } from './glob.mts';

/*
 * Which stories a change can affect, by a record of the files each story ran. The record
 * answers for one kind of change alone: to what a call of a file's functions does, for it says
 * who called them. Any other runs every story: too many costs time, too few hides a red one.
 */

/** A file that changed, by its path from the app's root; null where there is none. */
export type FileChange = {
  readonly path: string;
  readonly before: string | null;
  readonly after: string | null;
};

/** One that is there before and after. */
export type ChangedFile = {
  readonly path: string;
  readonly before: string;
  readonly after: string;
};

/**
 * What changed in a file: nothing that runs (types, comments, layout), only what a call of one
 * of its functions does, or anything else (what it does as it loads, or it is no code).
 */
export type ChangeKind = 'nothing' | 'functions' | 'code';

/** By story, the files it ran a function of. */
export type FilesRun = Readonly<Record<string, readonly string[]>>;

export type KnownStory = { readonly name: string; readonly test: string };

export type Affected =
  | { readonly kind: 'every'; readonly why: string }
  | { readonly kind: 'some'; readonly names: ReadonlySet<string> };

type Known = {
  readonly stories: readonly KnownStory[];
  readonly run: FilesRun;
  /** Globs of files no story reads; one that a story is recorded to run is read. */
  readonly ignore: readonly string[];
};

/** Files no story reads, whatever the app: documentation, types and the app's own unit tests. */
const NEVER_READ = [
  '**/*.md',
  '**/*.d.{ts,mts,cts}',
  'docs/**',
  '**/__tests__/**',
  '**/*.{test,spec}.{js,jsx,ts,tsx,mjs,mts,cjs,cts}',
];

const every = (why: string): Affected => ({ kind: 'every', why });

const byChange = (
  { path, before, after }: FileChange,
  { stories, run }: Known,
  kindOf: (change: ChangedFile) => ChangeKind,
): Affected => {
  if (before === null) return every(`${path} is new`);
  if (after === null) return every(`${path} is gone`);
  const kind = kindOf({ path, before, after });
  if (kind === 'nothing') return { kind: 'some', names: new Set() };
  if (kind === 'code') return every(`${path} changed outside its functions`);
  const ran = stories.filter(({ name }) => run[name]?.includes(path)).map(({ name }) => name);
  return ran.length > 0
    ? { kind: 'some', names: new Set(ran) }
    : every(`${path} changed, and no story is recorded to run it`);
};

/** The changes a story could see: not to its own test, nor to what none reads. */
const seen = (changes: readonly FileChange[], known: Known): readonly FileChange[] => {
  const unread = scopeMatcher({ include: [...NEVER_READ, ...known.ignore], exclude: [] });
  const read = new Set(Object.values(known.run).flat());
  const own = new Set(known.stories.map(({ test }) => test));
  return changes.filter(({ path }) => !own.has(path) && (read.has(path) || !unread(path)));
};

/** The stories these changes can affect, with those nothing is recorded of. */
export const affectedStories = (
  changes: readonly FileChange[],
  known: Known,
  kindOf: (change: ChangedFile) => ChangeKind,
): Affected => {
  const paths = new Set(changes.map(({ path }) => path));
  const names = new Set(
    known.stories
      .filter(({ name, test }) => known.run[name] === undefined || paths.has(test))
      .map(({ name }) => name),
  );
  for (const change of seen(changes, known)) {
    const affected = byChange(change, known, kindOf);
    if (affected.kind === 'every') return affected;
    for (const name of affected.names) names.add(name);
  }
  return { kind: 'some', names };
};
