import { fail } from './errors.mjs';
import { ACTION_FIELDS, isSelector, SELECTOR_SHAPE } from './ir.mjs';
import { requirementKind } from './requirements.mjs';
const invalid = (file, why) => fail('invalid-override', `${file}: ${why}`);
const isRecord = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const listOf = (file, value, key) => {
    if (value === undefined)
        return [];
    return Array.isArray(value) ? value : invalid(file, `${key} must be a list`);
};
/** The fields that name the element an action acts on, in whichever action has them. */
const SELECTOR_FIELDS = new Set(['target', 'anchor', 'until', 'from']);
/**
 * The ones that may be null, for no element: typing into the focused field, a scroll down
 * once, a swipe across the screen.
 */
const NO_ELEMENT = new Set(['type.target', 'scroll.until', 'swipe.from']);
/** The first field that should name an element and does not, with what it may be; or null. */
const notSelector = (action, fields) => {
    for (const field of fields.filter((name) => SELECTOR_FIELDS.has(name))) {
        const optional = NO_ELEMENT.has(`${action.kind}.${field}`);
        if (isSelector(action[field]) || (optional && action[field] === null))
            continue;
        return `${field} must be ${optional ? 'null or ' : ''}a selector, ${SELECTOR_SHAPE}`;
    }
    return null;
};
const toAction = (file, value, where) => {
    if (!isRecord(value))
        return invalid(file, `${where} must be a mapping`);
    const fields = ACTION_FIELDS[value.kind];
    if (fields === undefined)
        return invalid(file, `${where} has an unknown kind "${value.kind}"`);
    const missing = fields.filter((field) => !(field in value));
    if (missing.length > 0)
        return invalid(file, `${where} (${value.kind}) needs ${missing.join(', ')}`);
    const wrong = notSelector(value, fields);
    if (wrong !== null)
        return invalid(file, `${where} (${value.kind}): ${wrong}`);
    // What a switch asks for after its tap is actions too, held to the same rules.
    if (value.kind === 'setSwitch')
        listOf(file, value.after, `${where} (setSwitch): after`).forEach((item, index) => {
            toAction(file, item, `${where}, after ${index + 1}`);
        });
    return value;
};
/** A list of IR actions as an override (or a proposal) spells them; `where` names it in errors. */
export const parseActions = (where, raw) => listOf(where, raw, 'actions').map((value, index) => toAction(where, value, `action ${index + 1}`));
export const parseOverride = (file, raw) => {
    if (!isRecord(raw))
        return invalid(file, 'expected a mapping');
    const { hash } = raw;
    if (typeof hash !== 'string' || !hash.startsWith('sha256:'))
        return invalid(file, 'needs the scenario hash it was reviewed against (hash: sha256:…)');
    const actions = parseActions(file, raw.actions);
    if (actions.length === 0)
        return invalid(file, 'needs at least one action');
    const requirements = listOf(file, raw.requires, 'requires').map((kind) => ({
        kind: requirementKind(kind, file),
        reason: `override ${file}`,
    }));
    return { file, hash, actions, requirements };
};
