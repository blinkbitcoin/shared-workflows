import { scopeMatcher } from './glob.mjs';
/** Files no story reads, whatever the app: documentation, types and the app's own unit tests. */
const NEVER_READ = [
    '**/*.md',
    '**/*.d.{ts,mts,cts}',
    'docs/**',
    '**/__tests__/**',
    '**/*.{test,spec}.{js,jsx,ts,tsx,mjs,mts,cjs,cts}',
];
const every = (why) => ({ kind: 'every', why });
const byChange = ({ path, before, after }, { stories, run }, kindOf) => {
    if (before === null)
        return every(`${path} is new`);
    if (after === null)
        return every(`${path} is gone`);
    const kind = kindOf({ path, before, after });
    if (kind === 'nothing')
        return { kind: 'some', names: new Set() };
    if (kind === 'code')
        return every(`${path} changed outside its functions`);
    const ran = stories.filter(({ name }) => run[name]?.includes(path)).map(({ name }) => name);
    return ran.length > 0
        ? { kind: 'some', names: new Set(ran) }
        : every(`${path} changed, and no story is recorded to run it`);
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
    for (const change of seen(changes, known)) {
        const affected = byChange(change, known, kindOf);
        if (affected.kind === 'every')
            return affected;
        for (const name of affected.names)
            names.add(name);
    }
    return { kind: 'some', names };
};
