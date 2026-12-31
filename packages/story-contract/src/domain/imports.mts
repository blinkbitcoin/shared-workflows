import type { FileChange } from './affected.mts';

/*
 * Whether a module that came or went is explained by the files around it that changed. One that
 * something new imports is judged by what imports it. One that nothing does is found some other
 * way (by its place, its name, or an import that was there and led elsewhere), and then any
 * story may load it.
 */

const IMPORT = /\b(?:from|import|require)\s*\(?\s*(['"])([^'"\n]+)\1/g;
const CODE = /\.[cm]?[jt]sx?$/;
/** Loaded for the phone it is for, or in place of a package: no import names it. */
const BY_ITSELF = /\.(?:android|ios|native|web)\.[^/]+$|(?:^|\/)__mocks__\//;

const importsOf = (source: string | null): ReadonlySet<string> =>
  new Set([...(source ?? '').matchAll(IMPORT)].map(([, , name]) => name as string));

/** A path with its `.` and `..` steps taken. */
const taken = (path: string): string => {
  const steps: string[] = [];
  for (const step of path.split('/')) {
    if (step === '..') steps.pop();
    else if (step !== '.' && step !== '') steps.push(step);
  }
  return steps.join('/');
};

/** Whether an import in `from` is of `file`; one by an alias is, when it ends as the file does. */
const leadsTo = (from: string, name: string, file: string): boolean => {
  const names = [file, file.replace(CODE, ''), file.replace(/\/index\.[cm]?[jt]sx?$/, '')];
  if (name.startsWith('.')) return names.includes(taken(`${from}/../${name}`));
  const [, ...rest] = name.split('/');
  return rest.length > 0 && names.some((one) => `/${one}`.endsWith(`/${rest.join('/')}`));
};

/** The modules there are on one side alone, that a file which changed imports on that side alone. */
const onOneSide = (
  changes: readonly FileChange[],
  here: 'before' | 'after',
  there: 'before' | 'after',
): ReadonlySet<string> => {
  const alone = changes.filter(
    (one) => one[there] === null && CODE.test(one.path) && !BY_ITSELF.test(one.path),
  );
  const found = new Set<string>();
  const from = changes.filter((one) => one.before !== null && one.after !== null);
  // Grows as it goes: a new module may be there for another new one.
  for (const one of from) {
    const known = importsOf(one[there]);
    const newly = [...importsOf(one[here])].filter((name) => !known.has(name));
    for (const file of alone) {
      if (found.has(file.path) || !newly.some((name) => leadsTo(one.path, name, file.path)))
        continue;
      found.add(file.path);
      from.push(file);
    }
  }
  return found;
};

export const explained = (changes: readonly FileChange[]): ReadonlySet<string> =>
  new Set([...onOneSide(changes, 'after', 'before'), ...onOneSide(changes, 'before', 'after')]);
