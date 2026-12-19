import { configRecord, configText } from './config.mjs';
import { fail } from './errors.mjs';
const DEFAULTS = {
    root: '.',
    raw: '.cache/coverage',
    out: 'coverage-e2e',
    decisions: 'coverage-decisions.json',
};
const globs = (fields, key, required) => {
    const value = fields[key] ?? (required ? undefined : []);
    const valid = Array.isArray(value) &&
        (value.length > 0 || !required) &&
        value.every((item) => typeof item === 'string' && item !== '');
    return valid
        ? value
        : fail('config', `contract.coverage.${key} must be a list of globs${required ? '' : ' or left out'}`);
};
const optional = (fields, key) => fields[key] === undefined ? null : configText(fields, key);
/** The section, or null when the consumer has none (or null) and so collects no coverage. */
export const parseCoverageConfig = (raw) => {
    if (raw === undefined || raw === null)
        return null;
    const fields = configRecord(raw, 'contract.coverage');
    return {
        root: configText(fields, 'root', DEFAULTS.root),
        include: globs(fields, 'include', true),
        exclude: globs(fields, 'exclude', false),
        storyScript: configText(fields, 'storyScript'),
        raw: configText(fields, 'raw', DEFAULTS.raw),
        out: configText(fields, 'out', DEFAULTS.out),
        decisions: configText(fields, 'decisions', DEFAULTS.decisions),
        jest: optional(fields, 'jest'),
        knip: optional(fields, 'knip'),
    };
};
