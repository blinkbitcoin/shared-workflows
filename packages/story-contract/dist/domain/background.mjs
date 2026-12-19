import { configRecord } from './config.mjs';
import { fail } from './errors.mjs';
import { effectiveKeywords } from './step-definition.mjs';
export const NO_BACKGROUND_RULES = {
    required: false,
    setsNamespace: false,
    givens: new Map(),
};
const flag = (fields, key) => {
    const value = fields[key] ?? false;
    return typeof value === 'boolean'
        ? value
        : fail('config', `contract.background.${key} must be true or false`);
};
/** The namespaces the first `given` rule a text matches puts a scenario in; none when none. */
export const givenNamespaces = (text, namespaces) => namespaces.rules.find((rule) => rule.given?.test(text) === true)?.namespaces ?? [];
const givenFor = (name, value, namespaces) => {
    const where = `contract.background.givens.${name}`;
    if (namespaces === null || !namespaces.values.has(name))
        fail('config', `${where}: "${name}" is not a namespace of contract.namespaces`);
    if (typeof value !== 'string' || value === '')
        fail('config', `${where} must be the Given's text`);
    const set = givenNamespaces(value, namespaces);
    return set.length === 1 && set[0] === name
        ? value
        : fail('config', `${where}: "${value}" is not what a given rule puts in ${name} alone`);
};
const givensOf = (raw, namespaces) => raw === undefined
    ? new Map()
    : new Map(Object.entries(configRecord(raw, 'contract.background.givens')).map(([name, value]) => [
        name,
        givenFor(name, value, namespaces),
    ]));
export const parseBackgroundConfig = (raw, namespaces) => {
    if (raw === undefined)
        return NO_BACKGROUND_RULES;
    const fields = configRecord(raw, 'contract.background');
    const config = {
        required: flag(fields, 'required'),
        setsNamespace: flag(fields, 'setsNamespace'),
        givens: givensOf(fields.givens, namespaces),
    };
    if (config.setsNamespace && namespaces === null)
        fail('config', 'contract.background.setsNamespace needs contract.namespaces');
    return config;
};
/** The Given steps of the scenario's Background. */
const backgroundGivens = (scenario) => {
    const count = scenario.background ?? 0;
    const keywords = effectiveKeywords(scenario.steps.slice(0, count));
    return scenario.steps
        .slice(0, count)
        .filter((_, index) => keywords[index] === 'Given')
        .map((step) => step.text);
};
const setsNamespace = (givens, namespaces) => givens.some((text) => givenNamespaces(text, namespaces).length > 0);
/** Why the scenario is invalid under the consumer's Background rules, or null when it is not. */
export const backgroundProblem = (scenario, config, namespaces) => {
    if (config.required && (scenario.background ?? 0) === 0)
        return 'the story has no Background, which every story needs (contract.background.required)';
    if (config.setsNamespace &&
        namespaces !== null &&
        !setsNamespace(backgroundGivens(scenario), namespaces))
        return `its Background has no Given that sets the kind of ${namespaces.tag} (contract.background.setsNamespace)`;
    return null;
};
