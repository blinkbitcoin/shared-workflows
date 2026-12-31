import { scopeMatcher } from './glob.mts';
import { explained } from './imports.mts';

/*
 * Which stories a change can affect, from what each story was recorded to run (`run --jest
 * --record`). The answer is every story whenever the record cannot tell: a change it cannot
 * explain is never taken for one without effect.
 */

/** A file that changed, by its path from the app's root; null where there is no such file. */
export type FileChange = {
  readonly path: string;
  readonly before: string | null;
  readonly after: string | null;
};

export type ChangeKind =
  /** Nothing that runs is different: comments, types, layout. */
  | { readonly kind: 'nothing' }
  /** Texts alone, each as it was and as it is, without what the app fills in. */
  | { readonly kind: 'texts'; readonly phrases: readonly string[] }
  /** Only what a call of one of its functions does. */
  | { readonly kind: 'functions' }
  /** What it does as it loads, or it is no code. */
  | { readonly kind: 'code' };

/** What a story is known by here: its test, and the texts it finds things on screen by. */
export type KnownStory = {
  readonly name: string;
  readonly test: string;
  readonly texts: readonly string[];
};

/** The files each story ran, by story, as the last full run recorded them. */
export type FilesRun = Readonly<Record<string, readonly string[]>>;

export type Affected =
  | { readonly kind: 'every'; readonly why: string }
  | { readonly kind: 'some'; readonly names: ReadonlySet<string> };

/** Files no story reads, whatever the app: documentation, types and the app's own unit tests. */
const NEVER_READ: readonly string[] = [
  '**/*.md',
  '**/*.d.{ts,mts,cts}',
  'docs/**',
  '**/__tests__/**',
  '**/*.{test,spec}.{js,jsx,ts,tsx,mjs,mts,cjs,cts}',
];

const holds = (text: string, part: string): boolean =>
  text.toLowerCase().includes(part.toLowerCase());

/** Whether a story names a phrase, whole or in part: a story may check a part of a text. */
const mentions = ({ texts }: KnownStory, phrase: string): boolean =>
  texts.some((text) => holds(text, phrase) || holds(phrase, text));

type Known = {
  readonly stories: readonly KnownStory[];
  readonly run: FilesRun;
  /** Globs of files no story reads; one that a story is recorded to run is read. */
  readonly ignore: readonly string[];
};

type KindOf = (change: FileChange) => ChangeKind;

const namesOf = (stories: readonly KnownStory[]): Affected => ({
  kind: 'some',
  names: new Set(stories.map(({ name }) => name)),
});

const every = (why: string): Affected => ({ kind: 'every', why });

const ranBy = (path: string, { stories, run }: Known): readonly KnownStory[] =>
  stories.filter(({ name }) => run[name]?.includes(path));

/** The stories of a file there is no more or was not before. */
const byComing = ({ path, before }: FileChange, known: Known, isExplained: boolean): Affected => {
  if (isExplained) return namesOf(ranBy(path, known));
  return every(
    before === null
      ? `${path} is new, and nothing that changed has come to import it`
      : `${path} is gone, and nothing that changed has stopped importing it`,
  );
};

/** The stories of a file whose code changed. */
const byCode = (path: string, kind: 'functions' | 'code', known: Known): Affected => {
  const ran = ranBy(path, known);
  if (ran.length === 0) return every(`${path} changed, and no story is recorded to run it`);
  return kind === 'functions'
    ? namesOf(ran)
    : every(`${path} changed outside its functions, which any story may see`);
};

const byChange = (change: FileChange, known: Known, kindOf: KindOf): Affected => {
  const changed = kindOf(change);
  if (changed.kind === 'nothing') return namesOf([]);
  if (changed.kind !== 'texts') return byCode(change.path, changed.kind, known);
  return namesOf(
    known.stories.filter((story) => changed.phrases.some((phrase) => mentions(story, phrase))),
  );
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
  kindOf: KindOf,
): Affected => {
  const paths = new Set(changes.map(({ path }) => path));
  const names = new Set(
    known.stories
      .filter(({ name, test }) => known.run[name] === undefined || paths.has(test))
      .map(({ name }) => name),
  );
  const others = seen(changes, known);
  const placed = explained(others);
  for (const change of others) {
    const affected =
      change.before === null || change.after === null
        ? byComing(change, known, placed.has(change.path))
        : byChange(change, known, kindOf);
    if (affected.kind === 'every') return affected;
    for (const name of affected.names) names.add(name);
  }
  return { kind: 'some', names };
};
