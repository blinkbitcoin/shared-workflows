import { hitsOf, sumCounters, } from './coverage.mjs';
const countersByHash = (sessions) => {
    const byHash = new Map();
    for (const session of sessions)
        for (const [hash, counters] of Object.entries(session.files))
            byHash.set(hash, [...(byHash.get(hash) ?? []), counters]);
    return byHash;
};
const busiest = (versions) => versions.reduce((best, file) => (hitsOf(file) > hitsOf(best) ? file : best));
export const mergeSessions = (sessions, maps) => {
    const byPath = new Map();
    for (const [hash, all] of countersByHash(sessions)) {
        const fileMaps = maps.get(hash);
        if (fileMaps === undefined)
            continue;
        const file = { ...fileMaps, ...sumCounters(all), hash };
        byPath.set(file.path, [...(byPath.get(file.path) ?? []), file]);
    }
    const versions = [...byPath.values()];
    return {
        files: versions.map(busiest).toSorted((a, b) => a.path.localeCompare(b.path)),
        superseded: versions
            .filter((all) => all.length > 1)
            .map((all) => String(all[0]?.path))
            .toSorted(),
    };
};
/** The sessions by the story they belong to, stories sorted; those before any story left out. */
export const sessionsByStory = (sessions) => {
    const byStory = new Map();
    for (const session of sessions)
        if (session.story !== null)
            byStory.set(session.story, [...(byStory.get(session.story) ?? []), session]);
    return new Map([...byStory].toSorted(([a], [b]) => a.localeCompare(b)));
};
const tally = (counts) => ({
    covered: counts.filter((count) => count > 0).length,
    total: counts.length,
});
export const summarize = (file) => ({
    path: file.path,
    statements: tally(Object.values(file.s)),
    branches: tally(Object.values(file.b).flat()),
    functions: Object.entries(file.fnMap).map(([key, entry]) => ({
        name: entry.name,
        line: entry.decl.start.line,
        loc: entry.loc,
        hits: file.f[key] ?? 0,
    })),
});
const add = (a, b) => ({
    covered: a.covered + b.covered,
    total: a.total + b.total,
});
const NONE = { covered: 0, total: 0 };
export const totalsOf = (summaries) => ({
    files: summaries.length,
    statements: summaries.map((file) => file.statements).reduce(add, NONE),
    branches: summaries.map((file) => file.branches).reduce(add, NONE),
    functions: summaries.map((file) => tally(file.functions.map((fn) => fn.hits))).reduce(add, NONE),
});
/** A tally as a percentage with one decimal; 100 for nothing to cover. */
export const percent = ({ covered, total }) => total === 0 ? 100 : Math.round((covered / total) * 1000) / 10;
