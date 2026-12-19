import { contentHash } from './hash.mjs';
import { namespaceSet, namespaceSetProblem } from './namespaces.mjs';
/*
 * The proposer's classify mode: the scenarios no rule or reviewed entry classifies, in
 * batches, each sent with the namespaces and what they mean, answered with the set of
 * namespaces the scenario runs in (empty when the model is unsure) and the reason, for every
 * scenario. Every answer is checked before it is written as a proposed overlay entry: the
 * scenario is one of the batch, every namespace one the config declares, the hash the
 * scenario's own.
 */
/** Scenarios per request: few enough to read each story whole, enough to fit the limits. */
export const CLASSIFY_BATCH_SIZE = 70;
const batchName = (scenarios) => `namespaces-${contentHash(scenarios.map((item) => item.key).join('\n')).slice(7, 15)}`;
/** The scenarios, at most `top` of them, in batches of `size`. */
export const planClassifyBatches = (scenarios, { top, size }) => {
    const chosen = scenarios.slice(0, top);
    return Array.from({ length: Math.ceil(chosen.length / size) }, (_, index) => {
        const group = chosen.slice(index * size, (index + 1) * size);
        return { name: batchName(group), scenarios: group };
    });
};
const STRING = { type: 'string' };
export const CLASSIFY_SCHEMA = {
    type: 'object',
    additionalProperties: false,
    required: ['classifications'],
    properties: {
        classifications: {
            type: 'array',
            items: {
                type: 'object',
                additionalProperties: false,
                required: ['scenario', 'namespaces', 'why'],
                properties: {
                    scenario: STRING,
                    namespaces: { type: 'array', items: STRING },
                    why: STRING,
                },
            },
        },
    },
};
const isClassified = (value) => {
    const fields = value;
    return (typeof fields?.scenario === 'string' &&
        Array.isArray(fields.namespaces) &&
        fields.namespaces.every((item) => typeof item === 'string') &&
        typeof fields.why === 'string');
};
/** A model's answer as classifications; anything out of shape is null. */
export const parseClassifyOutput = (value) => {
    const list = value?.classifications;
    return Array.isArray(list) && list.every(isClassified) ? list : null;
};
const problemOf = (config, scenarios, item) => {
    if (!scenarios.has(item.scenario))
        return 'names no scenario of the batch';
    if (item.namespaces.length === 0)
        return 'the model is unsure';
    return namespaceSetProblem(config.values, item.namespaces);
};
/** The answers that check out, as overlay entries with the scenario's own hash, and the rest. */
export const checkClassifications = (config, batch, answers) => {
    const scenarios = new Map(batch.scenarios.map((item) => [item.key, item]));
    const valid = new Map();
    const rejected = [];
    for (const item of answers) {
        const problem = problemOf(config, scenarios, item) ?? (valid.has(item.scenario) ? 'answered twice' : null);
        if (problem !== null) {
            rejected.push({
                proposal: `${item.scenario}: [${item.namespaces.join(', ')}] (${item.why})`,
                reason: problem,
            });
            continue;
        }
        const { hash } = scenarios.get(item.scenario);
        valid.set(item.scenario, {
            namespaces: namespaceSet(config.values, item.namespaces),
            hash,
            why: item.why,
        });
    }
    return { valid, rejected };
};
/** An overlay file's content for the entries, as the overlay is written. */
export const renderOverlay = (comment, entries) => ({
    $comment: comment,
    scenarios: Object.fromEntries(entries),
});
