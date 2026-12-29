/** The story proxy as that place. */
export const proxyNetwork = (proxy) => {
    let names = [];
    return {
        on: () => names,
        quiet: () => proxy.quiet(),
        turn: (next, rules) => {
            names = next;
            proxy.rules(rules);
        },
    };
};
const NO_NETWORK = 'network-fault: no story proxy is running between the app and the backend';
/** `on` as a flow gives it: a fixture's parameters are text. */
const switched = (on) => {
    if (on !== 'true' && on !== 'false')
        throw new Error(`network-fault: on must be true or false, not "${String(on)}"`);
    return on === 'true';
};
/** The faults that are on once this one is turned on, last of them, or off. */
const withFault = (names, name, on) => {
    const others = names.filter((other) => other !== name);
    return on ? [...others, name] : others;
};
/** The faults an app's stories may turn on, each a rule for its requests. */
export const networkFaults = (faults) => {
    const byName = new Map(Object.entries(faults));
    const ruleOf = (name) => {
        const rule = byName.get(String(name));
        if (rule === undefined)
            throw new Error(`network-fault: no fault "${String(name)}" (${[...byName.keys()].join(', ')})`);
        return rule;
    };
    return {
        fromStart: (network, asked) => {
            const names = asked ? asked.split(',') : [];
            const rules = names.map(ruleOf);
            if (network)
                network.turn(names, rules);
            else if (names.length > 0)
                throw new Error(NO_NETWORK);
        },
        fixture: (network) => async (params) => {
            const name = String(params.name);
            ruleOf(params.name);
            const on = switched(params.on);
            if (!network)
                throw new Error(NO_NETWORK);
            // Under an app that has loaded what it shows, not among the requests it is still making.
            if (on)
                await network.quiet();
            const names = withFault(network.on(), name, on);
            network.turn(names, names.map(ruleOf));
            return { on: names.join(',') };
        },
    };
};
