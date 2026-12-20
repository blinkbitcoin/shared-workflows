import { flowName } from './flows.mjs';
import { contentHash } from './hash.mjs';
import { PROPOSABLE, unlocks } from './readiness.mjs';
import { normalizeStep } from './resolution.mjs';
/*
 * The work queue of the LLM-assisted proposer: the pending step patterns, each with a few
 * real lines and the scenarios they come from, cut into batches of a fixed size. By default
 * the patterns that would complete the most scenarios go first (their weighted unlock,
 * `readiness.mts`); `frequency` puts the most frequent first instead. Text the app lacks is
 * not a step to propose, so only unmatched and declined steps count.
 */
/** The order patterns are proposed in: by the scenarios they complete, or by frequency. */
export const PATTERN_ORDERS = ['unlock', 'frequency'];
/** How many lines and scenarios of a pattern a batch shows the model. */
export const EXAMPLE_LINES = 3;
export const EXAMPLE_SCENARIOS = 2;
const hitsOf = (outcome) => {
    const scenario = {
        storyId: outcome.storyId,
        area: outcome.area,
        slug: outcome.slug,
        name: outcome.scenario,
        key: flowName(outcome.storyId, outcome.slug),
    };
    return outcome.pending
        .filter((step) => PROPOSABLE.has(step.kind))
        .map((step) => ({ line: step.step, scenario }));
};
const firstUnique = (items, key, max) => items
    .filter((item, index) => items.findIndex((other) => key(other) === key(item)) === index)
    .slice(0, max);
const byCountThenText = (a, b) => b.count - a.count || (a.pattern < b.pattern ? -1 : 1);
const ORDERS = {
    frequency: byCountThenText,
    unlock: (a, b) => b.unlock - a.unlock || byCountThenText(a, b),
};
/** The pending patterns of the outcomes, optionally of one area, in the order asked. */
export const pendingPatterns = (outcomes, area, order) => {
    const scope = outcomes.filter((outcome) => area === null || outcome.area === area);
    const scores = unlocks(scope);
    return [...Map.groupBy(scope.flatMap(hitsOf), (hit) => normalizeStep(hit.line))]
        .map(([pattern, group]) => ({
        pattern,
        count: group.length,
        unlock: scores.get(pattern).weighted,
        lines: firstUnique(group, (hit) => hit.line, EXAMPLE_LINES).map((hit) => hit.line),
        scenarios: firstUnique(group, (hit) => hit.scenario.key, EXAMPLE_SCENARIOS).map((hit) => hit.scenario),
    }))
        .toSorted(ORDERS[order]);
};
/** A batch's name: stable for the same patterns, so a re-run maps to the same files. */
export const batchName = (patterns) => `llm-${contentHash(patterns.map((item) => item.pattern).join('\n')).slice(7, 15)}`;
/** The first `top` patterns, in batches of `size`. */
export const planBatches = (patterns, { top, size }) => {
    const chosen = patterns.slice(0, top);
    const batches = [];
    for (let start = 0; start < chosen.length; start += size) {
        const group = chosen.slice(start, start + size);
        batches.push({ name: batchName(group), patterns: group });
    }
    return batches;
};
/** Every scenario a batch shows, each once, in order. */
export const batchScenarios = (batch) => firstUnique(batch.patterns.flatMap((item) => item.scenarios), (scenario) => scenario.key, Number.POSITIVE_INFINITY);
