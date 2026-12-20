import { fail } from './errors.mjs';
const isRecord = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value, where) => typeof value === 'string' && value !== ''
    ? value
    : fail('config', `${where} must be a description`);
const entryOf = (name, raw, file) => {
    const where = `${file}: ${name}`;
    if (!isRecord(raw))
        return fail('config', `${where} must be an object`);
    const params = raw.params ?? {};
    if (!isRecord(params))
        return fail('config', `${where}.params must be an object`);
    return {
        description: text(raw.description, `${where}.description`),
        params: new Map(Object.entries(params).map(([param, meaning]) => [
            param,
            text(meaning, `${where}.params.${param}`),
        ])),
    };
};
/** The catalog module's default export: `{ <fixture>: { description, params: { <param>: meaning } } }`. */
export const parseFixtureCatalog = (raw, file) => {
    if (!isRecord(raw))
        return fail('config', `${file} must export the fixtures by name`);
    return new Map(Object.entries(raw).map(([name, entry]) => [name, entryOf(name, entry, file)]));
};
/** The fixture requests among the actions, a switch's follow-up steps included. */
const requestsOf = (actions) => actions.flatMap((action) => {
    if (action.kind === 'runFixture')
        return [action];
    return action.kind === 'setSwitch' ? requestsOf(action.after ?? []) : [];
});
/** What the actions ask of fixtures the catalog does not have, each once, in order. */
export const fixtureProblems = (actions, catalog) => {
    const problems = requestsOf(actions).flatMap(({ name, params }) => {
        const entry = catalog.get(name);
        if (entry === undefined)
            return [`no fixture "${name}" (there are ${[...catalog.keys()].join(', ')})`];
        return Object.keys(params)
            .filter((param) => !entry.params.has(param))
            .map((param) => `${name} takes no "${param}" (it takes ${[...entry.params.keys()].join(', ')})`);
    });
    return [...new Set(problems)];
};
/** The catalog as the model reads it: each fixture, what it does, and its parameters. */
export const describeFixtures = (catalog) => [...catalog]
    .map(([name, { description, params }]) => [
    `- ${name}: ${description}`,
    ...[...params].map(([param, meaning]) => `  - ${param}: ${meaning}`),
].join('\n'))
    .join('\n');
