const SELECTOR = {
    text: 'text',
    a11y: 'a11yLabel',
};
/** A text control is scrolled to first (a long list); a labelled icon is tapped. */
export const actionsOf = (label, string) => {
    const target = { kind: SELECTOR[label.by], value: string(label.key) };
    return label.by === 'text'
        ? [
            { kind: 'scroll', until: target },
            { kind: 'tap', target },
        ]
        : [{ kind: 'tap', target }];
};
const recordHost = (best, { route, file, depth }) => {
    const current = best.get(file);
    if (current === undefined || depth < current.depth)
        best.set(file, { route, depth, tied: false });
    else if (depth === current.depth)
        best.set(file, { ...current, tied: true });
};
export const hostsOf = (distances) => {
    const best = new Map();
    for (const [route, files] of distances)
        for (const [file, depth] of files)
            recordHost(best, { route, file, depth });
    return new Map([...best].flatMap(([file, item]) => (item.tied ? [] : [[file, item.route]])));
};
/** Every screen's controls, from the modules each hosts. */
export const edgesOf = (hosts, triggers) => [...hosts].flatMap(([file, host]) => triggers(file).map((trigger) => ({ host, ...trigger })));
/** The route of the screen that renders a navigator's component, or null. */
const hostOf = (input, component) => component === null
    ? null
    : (input.navigation.screens.find((screen) => screen.component === component)?.route ?? null);
const firstReaches = (input, reaches) => {
    const tabs = input.navigation.screens.filter((screen) => screen.tabLabel !== null);
    for (const screen of tabs)
        reaches.set(screen.route, {
            from: null,
            actions: [
                {
                    kind: 'tap',
                    target: { kind: 'a11yLabel', value: input.string(screen.tabLabel) },
                },
            ],
        });
    return tabs.map((screen) => screen.route);
};
/** The derived edges out of a screen: its controls, and the first screen of a navigator in it. */
const derivedOut = (input, host) => [
    ...input.navigation.navigators.flatMap((navigator) => hostOf(input, navigator.component) === host && navigator.initial !== null
        ? [[navigator.initial, []]]
        : []),
    ...input.edges
        .filter((edge) => edge.host === host)
        .map((edge) => [edge.route, actionsOf(edge.label, input.string)]),
];
/** The edges out of a screen: the overlay's from it, and the derived ones to any other screen. */
const edgesOut = (input, fixed, host) => [
    ...derivedOut(input, host).filter(([route]) => !fixed.has(route)),
    ...[...fixed].flatMap(([route, reach]) => reach?.from === host ? [[route, [...reach.actions]]] : []),
];
const expandReaches = (ctx, reaches, queue) => {
    for (let index = 0; index < queue.length; index++) {
        const host = queue[index];
        for (const [route, actions] of edgesOut(ctx.input, ctx.fixed, host)) {
            if (reaches.has(route) || route === host)
                continue;
            reaches.set(route, { from: host, actions });
            queue.push(route);
        }
    }
};
/** The paths found breadth first from the start; the overlay's replace any found. */
export const reachesOf = (input) => {
    const reaches = new Map();
    const fixed = new Map([...input.overrides.screens].flatMap(([route, item]) => item.reach === undefined ? [] : [[route, item.reach]]));
    const queue = [
        ...firstReaches(input, reaches),
        ...[...fixed].flatMap(([route, reach]) => (reach?.from === null ? [route] : [])),
    ];
    expandReaches({ input, fixed }, reaches, queue);
    for (const [route, reach] of fixed)
        if (reach === null)
            reaches.delete(route);
        else
            reaches.set(route, reach);
    return reaches;
};
const navigatorsOf = (input) => input.navigation.navigators.map((navigator) => ({
    name: navigator.name,
    kind: navigator.kind,
    host: hostOf(input, navigator.component),
}));
/** The screen's path, held to the namespaces the overlay gives it, if any. */
const derivedReach = (reach, override) => {
    if (reach === undefined)
        return null;
    return override?.namespaces === undefined ? reach : { ...reach, namespaces: override.namespaces };
};
/** Its paths: none for the namespaces a launch lands on it in, then the derived one. */
const reachFor = (reach, override) => {
    const derived = derivedReach(reach, override);
    if (override?.startsIn === undefined)
        return derived;
    const start = { from: null, actions: [], namespaces: override.startsIn };
    return derived === null ? start : [start, derived];
};
const screenOf = (input, source, reaches) => {
    const override = input.overrides.screens.get(source.route);
    const titles = [...new Set([...source.titles.map(input.string), ...(override?.titles ?? [])])];
    const shown = source.header
        ? source.titles.slice(0, 1).map((key) => ({ kind: 'text', value: input.string(key) }))
        : [];
    const ruled = input.overrides.rules
        .filter((rule) => rule.routes.test(source.route))
        .flatMap((rule) => rule.requires);
    return {
        route: source.route,
        navigator: source.navigator,
        titles,
        reach: reachFor(reaches.get(source.route), override),
        landmarks: override?.landmarks ?? shown,
        requires: [...new Set([...ruled, ...(override?.requires ?? [])])],
    };
};
/** The map, navigators and screens in source order. */
export const buildAppMap = (input) => {
    const reaches = reachesOf(input);
    return {
        navigators: navigatorsOf(input),
        screens: input.navigation.screens.map((source) => screenOf(input, source, reaches)),
    };
};
