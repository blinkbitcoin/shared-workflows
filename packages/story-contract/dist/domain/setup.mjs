const isRequestOf = (name, action) => action.kind === 'runFixture' && action.name === name;
/** The two sets of parameters as one, or null when they give one key different values. */
const merged = (into, params) => {
    const clash = Object.entries(params).some(([key, value]) => key in into && into[key] !== value);
    return clash ? null : { ...into, ...params };
};
const fold = (name) => (folded, action) => {
    const params = isRequestOf(name, action) ? merged(folded.params, action.params) : null;
    return params === null
        ? { params: folded.params, rest: [...folded.rest, action] }
        : { params, rest: folded.rest };
};
/** The leading launch, if the actions start with one, and everything after it. */
const splitLaunch = (actions) => actions[0]?.kind === 'launch'
    ? { launch: [actions[0]], after: actions.slice(1) }
    : { launch: [], after: actions };
/**
 * The actions with the variant's fixture run once after the launch, every compatible request
 * of it merged in; unchanged when the variant has no fixture.
 */
export const withSetup = (actions, fixture) => {
    if (fixture === null)
        return actions;
    const { launch, after } = splitLaunch(actions);
    const step = fold(fixture.name);
    let folded = { params: fixture.params, rest: [] };
    for (const action of after)
        folded = step(folded, action);
    const { params, rest } = folded;
    const setup = { kind: 'runFixture', name: fixture.name, params };
    return [...launch, setup, ...rest];
};
