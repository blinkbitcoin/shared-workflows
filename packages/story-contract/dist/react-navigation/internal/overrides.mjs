const invalid = (where, why) => {
    throw new Error(`app-map.overrides.json: ${where}: ${why}`);
};
const record = (value, where) => typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value
    : invalid(where, 'must be an object');
const only = (fields, keys, where) => {
    const extra = Object.keys(fields).find((key) => !keys.includes(key));
    return extra === undefined ? fields : invalid(where, `has an unknown field "${extra}"`);
};
const texts = (value, where) => {
    if (value === undefined)
        return [];
    const list = Array.isArray(value) ? value : [];
    return list.length > 0 && list.every((item) => typeof item === 'string' && item !== '')
        ? list
        : invalid(where, 'must be a list of texts');
};
const one = (fields, where) => {
    const entries = Object.entries(fields);
    return entries.length === 1
        ? entries[0]
        : invalid(where, 'must have one field');
};
const SELECTORS = {
    text: 'text',
    a11y: 'a11yLabel',
    prefix: 'textStartsWith',
    rowPrefix: 'textStartsWith',
};
const selector = (value, where, context) => {
    const [by, key] = one(record(value, where), where);
    const kind = SELECTORS[by] ?? invalid(where, `"${by}" is not text, a11y, prefix or rowPrefix`);
    if (typeof key !== 'string')
        return invalid(where, 'needs a translation key');
    const resolved = context.string(key);
    return { kind, value: by === 'rowPrefix' ? `${resolved}: ` : resolved };
};
const step = (value, where, context) => {
    const [kind, target] = one(record(value, where), where);
    if (kind === 'tap')
        return { kind, target: selector(target, `${where}.tap`, context) };
    if (kind === 'scroll')
        return { kind, until: selector(target, `${where}.scroll`, context) };
    return invalid(where, `"${kind}" is not tap or scroll`);
};
const route = (value, where, context) => typeof value === 'string' && context.routes.has(value)
    ? value
    : invalid(where, `"${String(value)}" is not a route the app's navigators declare`);
const reachOf = (value, where, context) => {
    if (value === null)
        return null;
    const fields = only(record(value, where), ['from', 'via'], where);
    const via = Array.isArray(fields.via) ? fields.via : invalid(`${where}.via`, 'must be a list');
    return {
        from: fields.from === null ? null : route(fields.from, `${where}.from`, context),
        actions: via.map((item, index) => step(item, `${where}.via[${index}]`, context)),
    };
};
const screenOf = (value, where, context) => {
    const fields = only(record(value, where), ['$comment', 'titles', 'reach', 'landmarks', 'requires', 'namespaces', 'startsIn'], where);
    const landmarks = fields.landmarks === undefined ? undefined : fields.landmarks;
    return {
        titles: texts(fields.titles, `${where}.titles`),
        ...('reach' in fields ? { reach: reachOf(fields.reach, `${where}.reach`, context) } : {}),
        ...(landmarks === undefined
            ? {}
            : {
                landmarks: (Array.isArray(landmarks)
                    ? landmarks
                    : invalid(`${where}.landmarks`, 'must be a list')).map((item, index) => selector(item, `${where}.landmarks[${index}]`, context)),
            }),
        requires: texts(fields.requires, `${where}.requires`),
        ...(fields.namespaces === undefined
            ? {}
            : { namespaces: texts(fields.namespaces, `${where}.namespaces`) }),
        ...(fields.startsIn === undefined
            ? {}
            : { startsIn: texts(fields.startsIn, `${where}.startsIn`) }),
    };
};
const ruleOf = (value, where) => {
    const fields = only(record(value, where), ['routes', 'requires'], where);
    if (typeof fields.routes !== 'string')
        return invalid(`${where}.routes`, 'must be a pattern');
    return {
        routes: new RegExp(fields.routes),
        requires: texts(fields.requires, `${where}.requires`),
    };
};
/** The overlay, checked against the app's routes and strings. */
export const parseOverrides = (raw, context) => {
    const fields = only(record(raw, 'the file'), ['$comment', 'requires', 'screens'], 'the file');
    const rules = Array.isArray(fields.requires) ? fields.requires : [];
    const screens = Object.entries(record(fields.screens ?? {}, 'screens'));
    return {
        rules: rules.map((rule, index) => ruleOf(rule, `requires[${index}]`)),
        screens: new Map(screens.map(([name, value]) => [
            route(name, `screens.${name}`, context),
            screenOf(value, `screens.${name}`, context),
        ])),
    };
};
