import { configRecord, configText } from './config.mjs';
import { fail } from './errors.mjs';
const DEFAULTS = { width: 390, height: 844, scale: 2, workers: 4, browser: 'chrome' };
const count = ({ fields, label }, key, fallback) => {
    const value = fields[key] ?? fallback;
    return typeof value === 'number' && value >= 0
        ? value
        : fail('config', `${label}.${key} must be a number, not ${JSON.stringify(value)}`);
};
const whole = (at, key, fallback) => {
    const value = count(at, key, fallback);
    return Number.isInteger(value)
        ? value
        : fail('config', `${at.label}.${key} must be a whole number, not ${value}`);
};
const section = (value, label) => ({
    fields: configRecord(value ?? {}, label),
    label,
});
const texts = (value, label) => {
    const fields = configRecord(value ?? {}, label);
    return Object.fromEntries(Object.keys(fields).map((name) => [name, configText(fields, name)]));
};
const exclusiveFixtures = (value) => {
    if (value === undefined)
        return [];
    if (!Array.isArray(value))
        return fail('config', 'contract.web.exclusive must be a list');
    return value.map((item, at) => {
        const label = `contract.web.exclusive[${at}]`;
        const fields = configRecord(item, label);
        return {
            fixture: configText(fields, 'fixture'),
            param: configText(fields, 'param'),
            unless: texts(fields.unless, `${label}.unless`),
        };
    });
};
/** The section, or null when the consumer has none and so has no web build to run on. */
export const parseWebConfig = (raw) => {
    if (raw === undefined || raw === null)
        return null;
    const fields = configRecord(raw, 'contract.web');
    const screen = section(fields.screen, 'contract.web.screen');
    const safeArea = section(screen.fields.safeArea, 'contract.web.screen.safeArea');
    return {
        url: configText(fields, 'url'),
        screen: {
            width: count(screen, 'width', DEFAULTS.width),
            height: count(screen, 'height', DEFAULTS.height),
            scale: count(screen, 'scale', DEFAULTS.scale),
            safeArea: { top: count(safeArea, 'top', 0), bottom: count(safeArea, 'bottom', 0) },
        },
        browser: configText(fields, 'browser', DEFAULTS.browser),
        workers: Math.max(1, whole({ fields, label: 'contract.web' }, 'workers', DEFAULTS.workers)),
        exclusive: exclusiveFixtures(fields.exclusive),
        notDrawn: texts(fields.notDrawn, 'contract.web.notDrawn'),
    };
};
