import { fixtureProblems } from '../domain/fixture-catalog.mjs';
import { unknownTexts } from '../domain/ir.mjs';
import { parseOverride } from '../domain/override.mjs';
const checkOne = (target, proposed) => {
    const hash = target.scenarios.get(proposed.scenario);
    if (hash === undefined)
        throw new Error('names no pending scenario of the batch');
    const file = `${proposed.scenario}.yaml`;
    if (target.existing.has(file))
        throw new Error(`${file} exists already`);
    const override = parseOverride(file, {
        hash,
        requires: proposed.requires,
        actions: JSON.parse(proposed.actions),
    });
    const unknown = unknownTexts(override.actions, target.catalog);
    if (unknown.length > 0)
        throw new Error(`text not in app: ${unknown.join(', ')}`);
    const asked = target.fixtures == null ? [] : fixtureProblems(override.actions, target.fixtures);
    if (asked.length > 0)
        throw new Error(`asks for ${asked.join('; ')}`);
    return override;
};
export const checkOverrides = (target, proposals) => {
    const valid = [];
    const rejected = [];
    for (const proposed of proposals) {
        try {
            valid.push(checkOne(target, proposed));
        }
        catch (error) {
            rejected.push({
                proposal: `${proposed.scenario}: ${proposed.actions}`,
                reason: error.message.split('\n', 1)[0],
            });
        }
    }
    return { valid, rejected };
};
