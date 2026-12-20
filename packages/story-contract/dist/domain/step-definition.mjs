import { fail } from './errors.mjs';
import { requirementKind } from './requirements.mjs';
/** `And` and `But` (and `*`) continue the keyword of the step before; Given at the start. */
const KEYWORDS = { Given: 'Given', When: 'When', Then: 'Then' };
export const effectiveKeywords = (steps) => {
    const keywords = [];
    for (const step of steps)
        keywords.push(KEYWORDS[step.keyword] ?? keywords.at(-1) ?? 'Given');
    return keywords;
};
const isDefinition = (value) => {
    const fields = value;
    return (typeof fields?.expression === 'string' &&
        typeof fields.build === 'function' &&
        Array.isArray(fields.requires) &&
        Array.isArray(fields.fixtures) &&
        typeof fields.priority === 'number');
};
/** A step module's default export as definitions tagged with their source, or a failure. */
export const stepDefinitionsOf = (source, exported) => {
    if (!Array.isArray(exported))
        return fail('invalid-step-library', `${source}: the default export must be a list of steps`);
    return exported.map((value, index) => {
        if (!isDefinition(value))
            return fail('invalid-step-library', `${source}: item ${index + 1} is not a step(…)`);
        for (const kind of value.requires)
            requirementKind(kind, `${source}: '${value.expression}'`);
        return { ...value, source };
    });
};
