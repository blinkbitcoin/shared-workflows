import { scopeMatcher } from './glob.mjs';
import { explained } from './imports.mjs';
/** Files no story reads, whatever the app: documentation, types and the app's own unit tests. */
const NEVER_READ = [
    '**/*.md',
    '**/*.d.{ts,mts,cts}',
    'docs/**',
    '**/__tests__/**',
    '**/*.{test,spec}.{js,jsx,ts,tsx,mjs,mts,cjs,cts}',
];
const holds = (text, part) => text.toLowerCase().includes(part.toLowerCase());
/** Whether a story names a phrase, whole or in part: a story may check a part of a text. */
const mentions = ({ texts }, phrase) => texts.some((text) => holds(text, phrase) || holds(phrase, text));
const namesOf = (stories) => ({
    kind: 'some',
    names: new Set(stories.map(({ name }) => name)),
});
const every = (why) => ({ kind: 'every', why });
const ranBy = (path, { stories, run }) => stories.filter(({ name }) => run[name]?.includes(path));
/** The stories of a file there is no more or was not before. */
const byComing = ({ path, before }, known, isExplained) => {
    if (isExplained)
        return namesOf(ranBy(path, known));
    return every(before === null
        ? `${path} is new, and nothing that changed has come to import it`
        : `${path} is gone, and nothing that changed has stopped importing it`);
};
/** The stories of a file whose code changed. */
const byCode = (path, kind, known) => {
    const ran = ranBy(path, known);
    if (ran.length === 0)
        return every(`${path} changed, and no story is recorded to run it`);
    return kind === 'functions'
        ? namesOf(ran)
        : every(`${path} changed outside its functions, which any story may see`);
};
const byChange = (change, known, kindOf) => {
    const changed = kindOf(change);
    if (changed.kind === 'nothing')
        return namesOf([]);
    if (changed.kind !== 'texts')
        return byCode(change.path, changed.kind, known);
    return namesOf(known.stories.filter((story) => changed.phrases.some((phrase) => mentions(story, phrase))));
};
/** The changes a story could see: not to its own test, nor to what none reads. */
const seen = (changes, known) => {
    const unread = scopeMatcher({ include: [...NEVER_READ, ...known.ignore], exclude: [] });
    const read = new Set(Object.values(known.run).flat());
    const own = new Set(known.stories.map(({ test }) => test));
    return changes.filter(({ path }) => !own.has(path) && (read.has(path) || !unread(path)));
};
/** The stories these changes can affect, with those nothing is recorded of. */
export const affectedStories = (changes, known, kindOf) => {
    const paths = new Set(changes.map(({ path }) => path));
    const names = new Set(known.stories
        .filter(({ name, test }) => known.run[name] === undefined || paths.has(test))
        .map(({ name }) => name));
    const others = seen(changes, known);
    const placed = explained(others);
    for (const change of others) {
        const affected = change.before === null || change.after === null
            ? byComing(change, known, placed.has(change.path))
            : byChange(change, known, kindOf);
        if (affected.kind === 'every')
            return affected;
        for (const name of affected.names)
            names.add(name);
    }
    return { kind: 'some', names };
};
