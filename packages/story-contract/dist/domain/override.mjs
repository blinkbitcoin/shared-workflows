import { fail } from './errors.mjs';
import { ACTION_FIELDS } from './ir.mjs';
import { requirementKind } from './requirements.mjs';
const invalid = (file, why) => fail('invalid-override', `${file}: ${why}`);
const isRecord = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const listOf = (file, value, key) => {
    if (value === undefined)
        return [];
    return Array.isArray(value) ? value : invalid(file, `${key} must be a list`);
};
const toAction = (file, value, index) => {
    const where = `action ${index + 1}`;
    if (!isRecord(value))
        return invalid(file, `${where} must be a mapping`);
    const fields = ACTION_FIELDS[value.kind];
    if (fields === undefined)
        return invalid(file, `${where} has an unknown kind "${value.kind}"`);
    const missing = fields.filter((field) => !(field in value));
    if (missing.length > 0)
        return invalid(file, `${where} (${value.kind}) needs ${missing.join(', ')}`);
    return value;
};
/** A list of IR actions as an override (or a proposal) spells them; `where` names it in errors. */
export const parseActions = (where, raw) => listOf(where, raw, 'actions').map((value, index) => toAction(where, value, index));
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
