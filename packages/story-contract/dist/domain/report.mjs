import { flowName } from './flows.mjs';
import { closestToReady, unlocks } from './readiness.mjs';
import { describePending, normalizeStep } from './resolution.mjs';
import { reviewOf, sameBehaviour, scenarioStatus, scenariosOf, } from './variants.mjs';
/** The statuses compiling gives, in the order reports show them. */
export const COMPILE_STATUSES = [
    'ready',
    'device-only',
    'blocked',
    'pending',
    'needs-review',
    'invalid',
];
const EXAMPLES = 3;
export { normalizeStep };
const byCountThenText = (a, b) => {
    if (a.count !== b.count)
        return b.count - a.count;
    return a.text < b.text ? -1 : 1;
};
export const tally = (hits) => {
    const groups = Map.groupBy(hits, (hit) => hit.key);
    return [...groups]
        .map(([text, group]) => ({
        text,
        count: group.length,
        stories: [...new Set(group.map((hit) => hit.story))].slice(0, EXAMPLES),
    }))
        .toSorted(byCountThenText);
};
const countKinds = (area, kinds) => {
    const counts = Object.fromEntries(COMPILE_STATUSES.map((status) => [status, kinds.filter((kind) => kind === status).length]));
    return { area, total: kinds.length, counts };
};
const countArea = (area, outcomes) => countKinds(area, outcomes.map((outcome) => outcome.status.kind));
const countScenarios = (area, scenarios) => countKinds(area, scenarios.map((variants) => scenarioStatus(variants.map((variant) => variant.status.kind))));
const reasonsOf = (outcome) => {
    if (outcome.pending.length > 0)
        return outcome.pending.map(describePending);
    return outcome.status.reason === '' ? [] : [outcome.status.reason];
};
const toRow = (outcome) => ({
    id: outcome.storyId,
    kind: outcome.namespace,
    area: outcome.area,
    classifiedBy: outcome.classifiedBy,
    scenario: outcome.scenario,
    flow: flowName(outcome.storyId, outcome.slug),
    status: outcome.status.kind,
    reasons: reasonsOf(outcome),
    by: outcome.by,
    fixture: outcome.fixture,
    stale: outcome.stale,
});
/** The patterns' tallies with their unlock, ranked by it; a stable sort keeps ties by count. */
const unlockTallies = (patterns, outcomes) => {
    const scores = unlocks(outcomes);
    return patterns
        .map((item) => ({ ...item, ...scores.get(item.text) }))
        .toSorted((a, b) => b.weighted - a.weighted);
};
const pendingTally = (outcomes, kinds, key) => tally(outcomes.flatMap((outcome) => outcome.pending
    .filter((step) => kinds.includes(step.kind))
    .map((step) => ({ key: key(step), story: outcome.storyId }))));
const namespaced = (outcomes) => [
    ...Map.groupBy(outcomes.filter((outcome) => outcome.namespace !== null), (outcome) => outcome.namespace),
].map(([name, group]) => countArea(name, group));
const classificationOf = (scenarios) => {
    const named = scenarios.filter((outcome) => outcome.namespace !== null);
    const by = [...Map.groupBy(named, (outcome) => outcome.classifiedBy ?? '')]
        .filter(([name]) => name !== '')
        .map(([name, group]) => ({ by: name, count: group.length }))
        .toSorted((a, b) => b.count - a.count);
    return {
        by,
        unclassified: named
            .filter((outcome) => outcome.classifiedBy === null)
            .map((outcome) => flowName(outcome.storyId, outcome.slug)),
    };
};
const byArea = (outcomes, each) => [...Map.groupBy(outcomes, (outcome) => outcome.area)].map(([area, group]) => each(area, group));
/** The report over every variant, and the reviewed entries that are for no scenario. */
export const buildReport = (outcomes, orphans = []) => {
    const scenarios = scenariosOf(outcomes);
    const patterns = pendingTally(outcomes, ['unmatched', 'declined'], (step) => normalizeStep(step.step));
    const named = outcomes.some((outcome) => outcome.namespace !== null);
    return {
        rows: outcomes.map(toRow),
        areas: byArea(outcomes, (area, group) => countScenarios(area, scenariosOf(group))),
        total: countScenarios('all', scenarios),
        variants: countArea('all', outcomes),
        namespaces: namespaced(outcomes),
        areaNamespaces: named
            ? byArea(outcomes, (area, group) => ({ area, namespaces: namespaced(group) }))
            : [],
        sameBehaviour: sameBehaviour(scenarios),
        classification: classificationOf(scenarios.map((variants) => variants[0])),
        review: reviewOf(scenarios, orphans),
        patterns,
        unknownTexts: pendingTally(outcomes, ['unknown-text'], (step) => step.detail),
        unknownScreens: pendingTally(outcomes, ['unknown-screen'], (step) => step.detail),
        closest: closestToReady(outcomes),
        unlocks: unlockTallies(patterns, outcomes),
    };
};
