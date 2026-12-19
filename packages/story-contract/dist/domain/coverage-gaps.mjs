import { configRecord } from './config.mjs';
import { percent } from './coverage-merge.mjs';
import { fail } from './errors.mjs';
import { functionKeys } from './function-keys.mjs';
/*
 * What no story reaches: files no flow ever loaded, and functions of loaded files no flow
 * ever called. Each gap is shown with what the unit tests make of it (Jest's coverage) and
 * whether knip finds it unused, and with the product owner's verdict on it, if any: it needs
 * a story, it is dead code to delete, or it is kept for a reason no story will show. A verdict
 * is keyed by the file, or the file and function (`app/x.ts#name`); a verdict on what is no
 * longer a gap is listed as stale.
 */
export const VERDICTS = ['needs-story', 'delete', 'keep'];
const KEEP = /^keep: (.+)$/;
const decisionOf = (key, value) => {
    if (value === 'needs-story' || value === 'delete')
        return { verdict: value, reason: null };
    const reason = typeof value === 'string' ? KEEP.exec(value)?.[1] : undefined;
    return reason === undefined
        ? fail('config', `coverage decision "${key}" must be needs-story, delete or "keep: <reason>"`)
        : { verdict: 'keep', reason: reason.trim() };
};
/** The decisions file's object, or none when there is no file. */
export const parseDecisions = (raw) => raw === null
    ? new Map()
    : new Map(Object.entries(configRecord(raw, 'the coverage decisions')).map(([key, value]) => [
        key,
        decisionOf(key, value),
    ]));
const namesOf = (value) => Array.isArray(value)
    ? value.flatMap((item) => typeof item.name === 'string'
        ? [item.name]
        : [])
    : [];
/** A `knip --reporter json` report: `{ issues: [{ file, files: [...], exports: [{ name }] }] }`. */
export const parseKnip = (raw) => {
    const issues = raw?.issues;
    if (!Array.isArray(issues))
        return fail('config', 'the knip report has no issues list');
    const rows = issues.filter((row) => typeof row.file === 'string');
    return {
        files: new Set(rows
            .filter((row) => Array.isArray(row.files) && row.files.length > 0)
            .map((row) => String(row.file))),
        exports: new Map(rows.map((row) => [String(row.file), new Set(namesOf(row.exports))])),
    };
};
const fileJest = (input, file) => {
    if (input.jest === null)
        return null;
    const summary = input.jest.get(file);
    return summary === undefined
        ? 'not in its report'
        : `${percent(summary.statements)}% of statements`;
};
const fnJest = (input, file, fn) => {
    if (input.jest === null)
        return null;
    const match = input.jest
        .get(file)
        ?.functions.find((other) => other.name === fn.name && other.line === fn.line);
    if (match === undefined)
        return 'not in its report';
    return match.hits > 0 ? 'called' : 'not called';
};
const fileKnip = (input, file) => input.knip?.files.has(file) === true ? 'unused file' : null;
const fnKnip = (input, file, name) => input.knip?.exports.get(file)?.has(name) === true ? 'unused export' : null;
/** Undecided first, then by key. */
const ordered = (gaps) => gaps.toSorted((a, b) => Number(a.decision !== null) - Number(b.decision !== null) || a.key.localeCompare(b.key));
/** Whether any part of any flow called the function: its setup, if not its steps. */
const ranInSetup = (input, file, fn) => input.setup
    .get(file)
    ?.functions.some((other) => other.name === fn.name && other.line === fn.line && other.hits > 0) === true;
const uncalledOf = (input, file) => {
    const keys = functionKeys(file.path, file.functions, input.sources.get(file.path) ?? null);
    return file.functions
        .map((fn, index) => ({ fn, key: String(keys[index]) }))
        .filter(({ fn }) => fn.hits === 0)
        .map(({ fn, key }) => ({
        key,
        file: file.path,
        fn: { name: fn.name, line: fn.line },
        jest: fnJest(input, file.path, fn),
        knip: fnKnip(input, file.path, fn.name),
        setup: ranInSetup(input, file.path, fn),
        decision: input.decisions.get(key) ?? null,
    }));
};
export const coverageGaps = (input) => {
    const loaded = new Set(input.loaded.map((file) => file.path));
    const neverLoaded = input.scope
        .filter((file) => !loaded.has(file))
        .map((file) => ({
        key: file,
        file,
        fn: null,
        jest: fileJest(input, file),
        knip: fileKnip(input, file),
        setup: input.setup.has(file),
        decision: input.decisions.get(file) ?? null,
    }));
    const uncalled = input.loaded.flatMap((file) => uncalledOf(input, file));
    const keys = new Set([...neverLoaded, ...uncalled].map((gap) => gap.key));
    return {
        neverLoaded: ordered(neverLoaded),
        uncalled: ordered(uncalled),
        stale: [...input.decisions.keys()].filter((key) => !keys.has(key)).toSorted(),
    };
};
