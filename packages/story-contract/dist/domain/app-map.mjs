import { fail } from './errors.mjs';
import { isSelector, SELECTOR_SHAPE } from './ir.mjs';
import { parseActions } from './override.mjs';
import { requirementKind } from './requirements.mjs';
export const EMPTY_APP_MAP = { navigators: [], screens: [] };
const invalid = (why) => fail('config', `app map: ${why}`);
const record = (value, where) => typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value
    : invalid(`${where} must be a mapping`);
const list = (value, where) => Array.isArray(value) ? value : invalid(`${where} must be a list`);
const name = (value, where) => typeof value === 'string' && value !== '' ? value : invalid(`${where} must be a name`);
const nameOrNull = (value, where) => value === null ? null : name(value, where);
const toNavigator = (value, index) => {
    const where = `navigators[${index}]`;
    const fields = record(value, where);
    return {
        name: name(fields.name, `${where}.name`),
        kind: name(fields.kind, `${where}.kind`),
        host: nameOrNull(fields.host, `${where}.host`),
    };
};
/** The actions as an override spells them, failing as the rest of the map does. */
const actionsOf = (value, where) => {
    const items = list(value, `${where}.actions`);
    try {
        return parseActions(`app map: ${where}`, items);
    }
    catch (error) {
        return fail('config', error.message);
    }
};
/** A screen's paths, whichever way the map gives them. */
export const pathsOf = (screen) => {
    if (screen.reach === null)
        return [];
    return Array.isArray(screen.reach) ? screen.reach : [screen.reach];
};
const toPath = (value, where) => {
    const fields = record(value, where);
    const path = {
        from: nameOrNull(fields.from, `${where}.from`),
        actions: actionsOf(fields.actions, where),
    };
    if (fields.namespaces === undefined)
        return path;
    const namespaces = list(fields.namespaces, `${where}.namespaces`).map((item, at) => name(item, `${where}.namespaces[${at}]`));
    return namespaces.length > 0 ? { ...path, namespaces } : invalid(`${where}.namespaces is empty`);
};
const toReach = (value, where) => {
    if (value === null)
        return null;
    if (!Array.isArray(value))
        return toPath(value, where);
    return value.length > 0
        ? value.map((item, at) => toPath(item, `${where}[${at}]`))
        : invalid(`${where} is an empty list: give null for no path`);
};
const toSelector = (value, where) => isSelector(value) ? value : invalid(`${where} must be a selector, ${SELECTOR_SHAPE}`);
const toScreen = (value, index) => {
    const where = `screens[${index}]`;
    const fields = record(value, where);
    return {
        route: name(fields.route, `${where}.route`),
        navigator: name(fields.navigator, `${where}.navigator`),
        titles: list(fields.titles, `${where}.titles`).map((title, at) => name(title, `${where}.titles[${at}]`)),
        reach: toReach(fields.reach, `${where}.reach`),
        landmarks: list(fields.landmarks, `${where}.landmarks`).map((item, at) => toSelector(item, `${where}.landmarks[${at}]`)),
        requires: list(fields.requires, `${where}.requires`).map((kind) => requirementKind(kind, `app map: ${where}.requires`)),
    };
};
const unique = (names, what) => {
    const twice = names.find((item, index) => names.indexOf(item) !== index);
    if (twice !== undefined)
        invalid(`${what} "${twice}" is listed twice`);
};
/** The screens a screen's paths start from. */
const originsOf = (screen) => pathsOf(screen).flatMap((path) => (path.from === null ? [] : [path.from]));
/** Whether following any path's `from` from the screen comes back to one on the way (links resolve). */
const loops = (screens, at, passed = new Set()) => passed.has(at) ||
    originsOf(screens.get(at)).some((from) => loops(screens, from, new Set([...passed, at])));
/** A screen whose path leads back on itself, or null when every path ends at the start. */
const cycleOf = (screens) => [...screens.keys()].find((start) => loops(screens, start)) ?? null;
const checkLinks = (data) => {
    const routes = new Map(data.screens.map((screen) => [screen.route, screen]));
    const navigators = new Set(data.navigators.map((navigator) => navigator.name));
    const known = (route, what) => {
        if (route !== null && !routes.has(route))
            invalid(`${what} names no screen: "${route}"`);
    };
    for (const navigator of data.navigators)
        known(navigator.host, `navigator ${navigator.name}`);
    for (const screen of data.screens) {
        if (!navigators.has(screen.navigator))
            invalid(`screen ${screen.route} names no navigator: "${screen.navigator}"`);
        for (const from of originsOf(screen))
            known(from, `screen ${screen.route}'s reach`);
    }
    const cycle = cycleOf(routes);
    if (cycle !== null)
        invalid(`the path to ${cycle} leads back to itself`);
};
/** A consumer's app map, checked: every name it links resolves, and every path ends. */
export const parseAppMap = (raw) => {
    const fields = record(raw, 'the map');
    const data = {
        navigators: list(fields.navigators, 'navigators').map(toNavigator),
        screens: list(fields.screens, 'screens').map(toScreen),
    };
    unique(data.navigators.map((navigator) => navigator.name), 'navigator');
    unique(data.screens.map((screen) => screen.route), 'route');
    checkLinks(data);
    return data;
};
