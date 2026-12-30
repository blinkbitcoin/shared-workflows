import { scopeMatcher } from './glob.mjs';
/** Files no story reads, whatever the app: documentation and the app's own unit tests. */
const NEVER_READ = [
    '**/*.md',
    'docs/**',
    '**/__tests__/**',
    '**/*.{test,spec}.{js,jsx,ts,tsx,mjs,mts,cjs,cts}',
];
const CODE = /\.[cm]?[jt]sx?$/;
const holds = (text, part) => text.toLowerCase().includes(part.toLowerCase());
/** Whether a story names a phrase, whole or in part: a story may check a part of a text. */
const mentions = ({ texts }, phrase) => texts.some((text) => holds(text, phrase) || holds(phrase, text));
const namesOf = (stories) => ({
    kind: 'some',
    names: new Set(stories.map(({ name }) => name)),
});
/** The stories that change with a file whose code changed. */
const byCode = ({ path, before }, { stories, run }) => {
    const ran = stories.filter(({ name }) => run[name]?.includes(path));
    if (ran.length > 0)
        return namesOf(ran);
    // Nothing recorded could load it; what loads it now changed as well, and is judged itself.
    if (before === null && CODE.test(path))
        return namesOf([]);
    return { kind: 'every', why: `${path} changed, and no story is recorded to run it` };
};
const byFile = (change, known, kindOf) => {
    const own = known.stories.filter(({ test }) => test === change.path);
    if (own.length > 0)
        return namesOf(own);
    const changed = kindOf(change);
    if (changed.kind === 'nothing')
        return namesOf([]);
    return changed.kind === 'texts'
        ? namesOf(known.stories.filter((story) => changed.phrases.some((one) => mentions(story, one))))
        : byCode(change, known);
};
/** The stories these changes can affect, with those nothing is recorded of. */
export const affectedStories = (changes, known, kindOf) => {
    const unread = scopeMatcher({ include: [...NEVER_READ, ...known.ignore], exclude: [] });
    const own = new Set(known.stories.map(({ test }) => test));
    const names = new Set(known.stories.filter(({ name }) => known.run[name] === undefined).map(({ name }) => name));
    for (const change of changes.filter(({ path }) => own.has(path) || !unread(path))) {
        const affected = byFile(change, known, kindOf);
        if (affected.kind === 'every')
            return affected;
        for (const name of affected.names)
            names.add(name);
    }
    return { kind: 'some', names };
};
