import { fail } from './errors.mjs';
export const DEFAULT_SHOTS_LIMIT_BYTES = 30_000_000;
export const configRecord = (value, where) => typeof value === 'object' && value !== null
    ? value
    : fail('config', `${where} must be an object`);
export const configText = (fields, key, fallback) => {
    const value = fields[key] ?? fallback;
    return typeof value === 'string' && value !== ''
        ? value
        : fail('config', `${key} must be a non-empty string`);
};
const positive = (fields, key, fallback) => {
    const value = fields[key] ?? fallback;
    return typeof value === 'number' && value > 0
        ? value
        : fail('config', `${key} must be a positive number`);
};
const textList = (fields, key) => {
    const value = fields[key];
    const valid = value === undefined ||
        (Array.isArray(value) && value.every((item) => typeof item === 'string'));
    return valid
        ? value
        : fail('config', `${key} must be a list of strings`);
};
const sourceConfig = (fields) => {
    const pages = textList(fields, 'pages');
    const base = {
        repo: configText(fields, 'repo'),
        path: configText(fields, 'path'),
        ref: configText(fields, 'ref', 'main'),
    };
    return pages === undefined ? base : { ...base, pages };
};
export const parseImportConfig = (raw) => {
    const fields = configRecord(raw, 'the config');
    return {
        source: sourceConfig(configRecord(fields.source, 'source')),
        outputDir: configText(fields, 'outputDir', '.'),
        shotsLimitBytes: positive(fields, 'shotsLimitBytes', DEFAULT_SHOTS_LIMIT_BYTES),
    };
};
