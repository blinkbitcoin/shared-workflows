import { flowName } from './flows.mjs';
import { orphanReason, staleReason } from './review.mjs';
/*
 * A scenario runs as one variant per namespace it is classified into, each with its own
 * status. The scenario as a whole is only as far as its worst variant: green only when every
 * variant is green, ready only when every one is ready. A scenario in two or more namespaces
 * is the same behaviour verified in each, so the reports single out the ones whose variants
 * disagree.
 */
/** Statuses from worst to best: a scenario takes the first any of its variants has. */
const RANK = [
    'invalid',
    'needs-review',
    'red',
    'pending',
    'blocked',
    'device-only-skipped',
    'device-only',
    'ready',
    'green',
];
/** The status of a scenario whose variants (at least one) have these. */
export const scenarioStatus = (kinds) => RANK.find((kind) => kinds.includes(kind));
/** The variants of each scenario, in order: grouped by flow name. */
export const scenariosOf = (outcomes) => [
    ...Map.groupBy(outcomes, (outcome) => flowName(outcome.storyId, outcome.slug)).values(),
];
const differing = (variants) => {
    const [first] = variants;
    return {
        flow: flowName(first.storyId, first.slug),
        area: first.area,
        statuses: Object.fromEntries(variants.map((variant) => [String(variant.namespace), variant.status.kind])),
    };
};
/** The scenarios verified in several namespaces, and those whose variants end differently. */
export const sameBehaviour = (scenarios) => {
    const several = scenarios.filter((variants) => variants.length > 1);
    return {
        scenarios: several.length,
        namespaces: [...new Set(several.flat().map((variant) => String(variant.namespace)))],
        differ: several
            .filter((variants) => new Set(variants.map((variant) => variant.status.kind)).size > 1)
            .map(differing),
    };
};
const reviewItem = (variants) => {
    const [first] = variants;
    if (first.stale === null)
        return [];
    return [
        {
            flow: flowName(first.storyId, first.slug),
            namespaces: variants.flatMap((variant) => variant.namespace === null ? [] : [variant.namespace]),
            reason: staleReason(first.stale),
        },
    ];
};
export const reviewOf = (scenarios, orphans) => ({
    stale: scenarios.flatMap(reviewItem),
    orphans: orphans.map(orphanReason),
});
