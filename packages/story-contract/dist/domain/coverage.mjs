import { fail } from './errors.mjs';
/**
 * Where a flow is: its setup (the launch, then the fixtures and switches that bring the app
 * into the story's state, such as logging in through a developer screen), its steps (the
 * story itself), and its end, once the steps are done. Only what the steps run counts.
 */
export const PHASES = ['setup', 'steps', 'end'];
/** A session or file hash: it names a file the service writes, so nothing but a token. */
const TOKEN = /^[\w-]{1,128}$/;
const refuse = (message) => fail('fixture', `coverage: ${message}`);
const isRecord = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
export const token = (value, what) => typeof value === 'string' && TOKEN.test(value) ? value : refuse(`${what} must be a token`);
const countersOf = (entry, hash) => isRecord(entry.s) && isRecord(entry.f) && isRecord(entry.b)
    ? { s: entry.s, f: entry.f, b: entry.b }
    : refuse(`file ${hash} has no counters`);
const mapsOf = (entry, hash) => {
    if (entry.statementMap === undefined)
        return null;
    const valid = typeof entry.path === 'string' &&
        isRecord(entry.statementMap) &&
        isRecord(entry.fnMap) &&
        isRecord(entry.branchMap);
    if (!valid)
        return refuse(`file ${hash} has incomplete maps`);
    const { path, statementMap, fnMap, branchMap } = entry;
    return { path, statementMap, fnMap, branchMap };
};
const postedFile = ([hash, entry]) => {
    const fields = isRecord(entry) ? entry : refuse(`file ${hash} is not an object`);
    return {
        hash: token(hash, 'a file hash'),
        counters: countersOf(fields, hash),
        maps: mapsOf(fields, hash),
    };
};
/** `{ session, files: { <hash>: { s, f, b, [path, statementMap, fnMap, branchMap] } } }`. */
export const parseCoveragePost = (body) => {
    const fields = isRecord(body) ? body : refuse('the body must be an object');
    const files = isRecord(fields.files) ? fields.files : refuse('files must be an object');
    return {
        session: token(fields.session, 'session'),
        files: Object.entries(files).map(postedFile),
    };
};
const sumInto = (into, from) => {
    for (const [key, count] of Object.entries(from))
        into[key] = (into[key] ?? 0) + count;
};
const sumBranches = (into, from) => {
    for (const [key, counts] of Object.entries(from)) {
        const sums = into[key] ?? counts.map(() => 0);
        into[key] = sums.map((sum, index) => sum + (counts[index] ?? 0));
    }
};
/** The counters of the same file, summed. */
export const sumCounters = (all) => {
    const s = {};
    const f = {};
    const b = {};
    for (const counters of all) {
        sumInto(s, counters.s);
        sumInto(f, counters.f);
        sumBranches(b, counters.b);
    }
    return { s, f, b };
};
const lessInto = (from, less) => Object.fromEntries(Object.entries(from).map(([key, count]) => [key, Math.max(0, count - (less[key] ?? 0))]));
/** What ran since `less` was counted: the counters less those, never below none. */
export const lessCounters = (from, less) => less === undefined
    ? from
    : {
        s: lessInto(from.s, less.s),
        f: lessInto(from.f, less.f),
        b: Object.fromEntries(Object.entries(from.b).map(([key, counts]) => [
            key,
            counts.map((count, index) => Math.max(0, count - (less.b[key]?.[index] ?? 0))),
        ])),
    };
/**
 * What a session's story's own steps ran: its counters less its starting state. A session
 * that never sent during the steps ran none of them; one that began after they began, all.
 */
export const stepsOf = (session) => {
    if (session.phase === 'setup')
        return {};
    const { start } = session;
    if (start === null)
        return session.files;
    return Object.fromEntries(Object.entries(session.files).map(([hash, counters]) => [
        hash,
        lessCounters(counters, start[hash]),
    ]));
};
/** Every count of a file's counters added up: how much of it ran, as one number. */
export const hitsOf = ({ s, f, b }) => [...Object.values(s), ...Object.values(f), ...Object.values(b).flat()].reduce((sum, count) => sum + count, 0);
