import { variantName } from './flows.mjs';
import { normalizeStep } from './resolution.mjs';
/** Step patterns a definition can answer; the other pending kinds are the app's or the map's. */
export const PROPOSABLE = new Set(['unmatched', 'declined']);
const PIECES = {
    unmatched: (step) => normalizeStep(step.step),
    declined: (step) => normalizeStep(step.step),
    'unknown-text': (step) => `text not in app: ${step.detail}`,
    'unknown-fixture': (step) => `fixture not available: ${step.detail}`,
    'unknown-screen': (step) => step.detail,
    'mid-scenario': (step) => step.detail,
    'unproven-absence': (step) => step.detail,
};
/** What holds a scenario back, each once: its step patterns, missing texts and screens. */
export const missingPieces = (outcome) => [
    ...new Set(outcome.pending.map((step) => PIECES[step.kind](step))),
];
/** How many distinct step lines a pending scenario still needs. */
export const missingSteps = (outcome) => new Set(outcome.pending.map((step) => step.step)).size;
const proposablePieces = (outcome) => new Set(outcome.pending
    .filter((step) => PROPOSABLE.has(step.kind))
    .map((step) => normalizeStep(step.step)));
/** The weighted unlock of every proposable pattern of the outcomes. */
export const unlocks = (outcomes) => {
    const scores = new Map();
    for (const outcome of outcomes) {
        const pieces = missingPieces(outcome).length;
        for (const pattern of proposablePieces(outcome)) {
            const before = scores.get(pattern) ?? { weighted: 0, alone: 0 };
            scores.set(pattern, {
                weighted: before.weighted + 1 / pieces,
                alone: before.alone + (pieces === 1 ? 1 : 0),
            });
        }
    }
    return scores;
};
/** The most missing steps a scenario may have to count as close to ready. */
export const CLOSE = 3;
const byGroupSize = (a, b) => b.scenarios.length - a.scenarios.length || (a.missing < b.missing ? -1 : 1);
const groupsOf = (outcomes) => [...Map.groupBy(outcomes, (outcome) => missingPieces(outcome).toSorted().join(' + '))]
    .map(([missing, group]) => ({
    missing,
    scenarios: group.map(variantName),
}))
    .toSorted(byGroupSize);
/** The pending scenarios one, two and three steps from ready, grouped by what they miss. */
export const closestToReady = (outcomes) => {
    const pending = outcomes.filter((outcome) => outcome.pending.length > 0);
    return Array.from({ length: CLOSE }, (_, index) => {
        const close = pending.filter((outcome) => missingSteps(outcome) === index + 1);
        return { steps: index + 1, total: close.length, groups: groupsOf(close) };
    });
};
