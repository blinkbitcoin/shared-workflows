import { fail } from './errors.mjs';
const object = (properties) => ({
    type: 'object',
    additionalProperties: false,
    required: Object.keys(properties),
    properties,
});
const STRING = { type: 'string' };
const listOf = (items) => ({ type: 'array', items });
/** Every object closed and every field required: what strict structured output asks for. */
export const PROPOSAL_SCHEMA = object({
    steps: listOf(object({
        pattern: STRING,
        definition: STRING,
        examples: listOf(object({ line: STRING, actions: STRING })),
    })),
    overrides: listOf(object({ scenario: STRING, requires: listOf(STRING), actions: STRING })),
});
const invalid = (why) => fail('invalid-proposal', `the proposal ${why}`);
const record = (value, where) => typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value
    : invalid(`has no object at ${where}`);
const list = (value, where) => Array.isArray(value) ? value : invalid(`has no list at ${where}`);
const text = (fields, key, where) => {
    const value = fields[key];
    return typeof value === 'string' ? value : invalid(`has no text at ${where}.${key}`);
};
const toExample = (value, where) => {
    const fields = record(value, where);
    return { line: text(fields, 'line', where), actions: text(fields, 'actions', where) };
};
const toStep = (value, index) => {
    const where = `steps[${index}]`;
    const fields = record(value, where);
    return {
        pattern: text(fields, 'pattern', where),
        definition: text(fields, 'definition', where),
        examples: list(fields.examples, `${where}.examples`).map((item, at) => toExample(item, `${where}.examples[${at}]`)),
    };
};
const toOverride = (value, index) => {
    const where = `overrides[${index}]`;
    const fields = record(value, where);
    const requires = list(fields.requires, `${where}.requires`).map((item) => typeof item === 'string' ? item : invalid(`has a requirement that is not text at ${where}`));
    return {
        scenario: text(fields, 'scenario', where),
        requires,
        actions: text(fields, 'actions', where),
    };
};
/** A model's answer as a proposal, or a failure naming the first thing out of shape. */
export const parseProposalOutput = (value) => {
    const fields = record(value, 'the top');
    return {
        steps: list(fields.steps, 'steps').map(toStep),
        overrides: list(fields.overrides, 'overrides').map(toOverride),
    };
};
