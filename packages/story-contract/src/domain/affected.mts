import { scopeMatcher } from './glob.mts';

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
  | { readonly kind: 'code' };

/** What a story is known by here: its test, and the texts that test names. */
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

/** Files no story reads, whatever the app: documentation and the app's own unit tests. */
const NEVER_READ: readonly string[] = [
  '**/*.md',
  'docs/**',
  '**/__tests__/**',
  '**/*.{test,spec}.{js,jsx,ts,tsx,mjs,mts,cjs,cts}',
];

const CODE = /\.[cm]?[jt]sx?$/;

const holds = (text: string, part: string): boolean =>
  text.toLowerCase().includes(part.toLowerCase());

/** Whether a story names a phrase, whole or in part: a story may check a part of a text. */
const mentions = ({ texts }: KnownStory, phrase: string): boolean =>
  texts.some((text) => holds(text, phrase) || holds(phrase, text));

type Known = {
  readonly stories: readonly KnownStory[];
  readonly run: FilesRun;
  readonly ignore: readonly string[];
};

const namesOf = (stories: readonly KnownStory[]): Affected => ({
  kind: 'some',
  names: new Set(stories.map(({ name }) => name)),
});

/** The stories that change with a file whose code changed. */
const byCode = ({ path, before }: FileChange, { stories, run }: Known): Affected => {
  const ran = stories.filter(({ name }) => run[name]?.includes(path));
  if (ran.length > 0) return namesOf(ran);
  // Nothing recorded could load it; what loads it now changed as well, and is judged itself.
  if (before === null && CODE.test(path)) return namesOf([]);
  return { kind: 'every', why: `${path} changed, and no story is recorded to run it` };
};

const byFile = (change: FileChange, known: Known, kindOf: (change: FileChange) => ChangeKind) => {
  const own = known.stories.filter(({ test }) => test === change.path);
  if (own.length > 0) return namesOf(own);
  const changed = kindOf(change);
  if (changed.kind === 'nothing') return namesOf([]);
  return changed.kind === 'texts'
    ? namesOf(known.stories.filter((story) => changed.phrases.some((one) => mentions(story, one))))
    : byCode(change, known);
};

/** The stories these changes can affect, with those nothing is recorded of. */
export const affectedStories = (
  changes: readonly FileChange[],
  known: Known,
  kindOf: (change: FileChange) => ChangeKind,
): Affected => {
  const unread = scopeMatcher({ include: [...NEVER_READ, ...known.ignore], exclude: [] });
  const own = new Set(known.stories.map(({ test }) => test));
  const names = new Set(
    known.stories.filter(({ name }) => known.run[name] === undefined).map(({ name }) => name),
  );
  for (const change of changes.filter(({ path }) => own.has(path) || !unread(path))) {
    const affected = byFile(change, known, kindOf);
    if (affected.kind === 'every') return affected;
    for (const name of affected.names) names.add(name);
  }
  return { kind: 'some', names };
};
