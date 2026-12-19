import { pathsOf } from './app-map.mjs';
/** The reasons a navigation step is declined, which the reports group screens by. */
export const NOT_IN_MAP = 'screen not in the app map';
export const NO_PATH = 'no path to the screen in the app map';
export const AMBIGUOUS = 'screen name is ambiguous in the app map';
/** Declined because the screen's paths hold only for other namespaces than the scenario's. */
export const noPathFor = (namespace) => namespace === null
    ? 'no path to the screen without a namespace in the app map'
    : `no path to the screen for the ${namespace} namespace in the app map`;
/** A screen name as stories and maps are compared: lower case, no "the …" or "… screen". */
export const screenKey = (value) => value
    .toLowerCase()
    .replaceAll('’', "'")
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^the /, '')
    .replace(/ (?:screen|tab|page)$/, '');
const START = { actions: [], requires: [] };
/** The path from the start, or null when no path on the way holds. The map has no cycles. */
const pathOf = (route, screen) => {
    for (const reach of pathsOf(screen).filter(route.holds)) {
        const before = reach.from === null ? START : pathOf(route, route.routes.get(reach.from));
        if (before !== null)
            return {
                actions: [...before.actions, ...reach.actions],
                requires: [...new Set([...before.requires, ...screen.requires])],
            };
    }
    return null;
};
const holdsFor = (namespace) => (path) => path.namespaces === undefined || (namespace !== null && path.namespaces.includes(namespace));
const candidates = (map, key) => {
    const byRoute = map.screens.filter((screen) => screenKey(screen.route) === key);
    return byRoute.length > 0
        ? byRoute
        : map.screens.filter((screen) => screen.titles.some((title) => screenKey(title) === key));
};
const arrival = (screen) => {
    const [landmark] = screen.landmarks;
    return landmark === undefined ? [] : [{ kind: 'expectVisible', target: landmark }];
};
const none = (reason, name) => ({
    kind: 'none',
    reason: `${reason}: "${name}"`,
});
/** Why no path reaches the screens found: none at all, or none for the namespace. */
const noPath = (found, any, namespace) => {
    if (found.length === 0)
        return NOT_IN_MAP;
    return found.some((screen) => pathOf(any, screen) !== null) ? noPathFor(namespace) : NO_PATH;
};
/** How a scenario in the namespace (null: none) reaches the screen a story names, or why not. */
export const navigation = (map, name, namespace) => {
    const routes = new Map(map.screens.map((screen) => [screen.route, screen]));
    const found = candidates(map, screenKey(name));
    const route = { routes, holds: holdsFor(namespace) };
    const reachable = found.flatMap((screen) => {
        const path = pathOf(route, screen);
        return path === null ? [] : [{ screen, path }];
    });
    const [only, other] = reachable;
    if (other !== undefined)
        return none(`${AMBIGUOUS} (${reachable.map((item) => item.screen.route).join(', ')})`, name);
    if (only !== undefined)
        return {
            kind: 'route',
            screen: only.screen,
            actions: [...only.path.actions, ...arrival(only.screen)],
            requires: only.path.requires,
        };
    return none(noPath(found, { routes, holds: () => true }, namespace), name);
};
const quoted = (selector) => `${selector.kind === 'text' ? '' : `${selector.kind} `}"${selector.value}"`;
const ACTION_TEXT = {
    tap: (action) => `tap ${quoted(action.target)}`,
    scroll: (action) => {
        const { until } = action;
        return until === null ? 'scroll' : `scroll to ${quoted(until)}`;
    },
};
const actionText = (action) => ACTION_TEXT[action.kind]?.(action) ?? JSON.stringify(action);
const pathText = (path) => {
    const start = path.from === null ? 'start' : path.from;
    const only = path.namespaces === undefined ? '' : ` (${path.namespaces.join(', ')} only)`;
    return `${[start, ...path.actions.map(actionText)].join(' › ')}${only}`;
};
const reachText = (screen) => {
    const paths = pathsOf(screen);
    return paths.length === 0 ? 'no path (navigateTo declines it)' : paths.map(pathText).join(' | ');
};
const screenLine = (screen) => [
    `- ${screen.route} [${screen.navigator}]`,
    screen.titles.length === 0 ? '' : ` ${screen.titles.map((title) => `"${title}"`).join(' / ')}`,
    `: ${reachText(screen)}`,
    screen.landmarks.length === 0 ? '' : `; shows ${screen.landmarks.map(quoted).join(', ')}`,
    screen.requires.length === 0 ? '' : `; needs ${screen.requires.join(', ')}`,
].join('');
/** The map as the proposer is shown it: one line per navigator, then one per screen. */
export const renderAppMap = (map) => [
    ...map.navigators.map((navigator) => `- navigator ${navigator.name} (${navigator.kind})${navigator.host === null ? '' : ` in ${navigator.host}`}`),
    ...map.screens.map(screenLine),
].join('\n');
