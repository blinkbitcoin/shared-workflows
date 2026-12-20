import { flowName } from '../domain/flows.mjs';
import { UNCLASSIFIED } from '../domain/namespaces.mjs';
import { freshKeys, } from '../domain/refresh.mjs';
import { factsOf } from './resolve-plans.mjs';
/*
 * `refresh`'s own pieces: the stories as a snapshot to compare across an import (each
 * scenario with the namespaces it was classified into then), the refresh report over the
 * changes and the compile's status, and the variants a refresh's proposals are for.
 */
export const storySnapshots = (stories, classify) => stories.map((story) => ({
    id: story.entry.id,
    area: story.entry.area,
    hash: story.entry.hash,
    scenarios: story.scenarios.map((scenario) => ({
        key: flowName(story.entry.id, scenario.slug),
        hash: scenario.hash,
        namespaces: classify(factsOf(story, scenario)).namespaces,
    })),
}));
export const refreshReport = (where, changes, status) => {
    const fresh = freshKeys(changes);
    return {
        ...where,
        changes,
        review: status.review,
        unclassified: changes.scenarios
            .filter((item) => fresh.has(item.key) && item.namespaces.includes(UNCLASSIFIED))
            .map((item) => item.key),
    };
};
/** The variants of the scenarios the refresh added or changed. */
export const freshOutcomes = (outcomes, changes) => {
    const fresh = freshKeys(changes);
    return outcomes.filter((outcome) => fresh.has(flowName(outcome.storyId, outcome.slug)));
};
