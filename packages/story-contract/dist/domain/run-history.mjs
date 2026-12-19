import { fail } from './errors.mjs';
export const EMPTY_HISTORY = { formatVersion: 1, variants: {} };
/** How many runs of each variant are kept. */
export const HISTORY_LIMIT = 20;
/** A history file's contents, or the empty history for none; anything else fails. */
export const parseRunHistory = (raw, file) => {
    if (raw === null || raw === undefined)
        return EMPTY_HISTORY;
    const history = raw;
    return history.formatVersion === 1 &&
        typeof history.variants === 'object' &&
        history.variants !== null
        ? history
        : fail('config', `${file} is not a run history (formatVersion 1); delete it to start afresh`);
};
/** The history with this run's results added, the oldest dropped past the limit. */
export const recordRun = (history, records, run) => {
    const variants = { ...history.variants };
    for (const { id, flow, status, reason } of records) {
        const entry = { at: run.at, commit: run.commit, flow, status, reason };
        variants[id] = [...(variants[id] ?? []), entry].slice(-HISTORY_LIMIT);
    }
    return { formatVersion: 1, variants };
};
const flakyOf = (id, entries) => {
    const groups = new Map();
    for (const entry of entries)
        if (entry.commit !== null) {
            const key = `${entry.commit} ${entry.flow}`;
            groups.set(key, [...(groups.get(key) ?? []), entry]);
        }
    return [...groups.values()].flatMap((group) => {
        const reds = group.filter((entry) => entry.status === 'red');
        const green = group.length - reds.length;
        const last = reds.at(-1);
        return green === 0 || last === undefined
            ? []
            : [{ id, commit: String(last.commit), green, red: reds.length, lastReason: last.reason }];
    });
};
/** The variants that both passed and failed with one flow at one commit, by id. */
export const flakyVariants = (history) => Object.entries(history.variants).flatMap(([id, entries]) => flakyOf(id, entries));
/** Each variant's result in its latest run, by variant name. */
export const latestResults = (history) => new Map(Object.entries(history.variants).flatMap(([id, entries]) => {
    const last = entries.at(-1);
    return last === undefined ? [] : [[id, last.status]];
}));
