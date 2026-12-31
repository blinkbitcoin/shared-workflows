import { fail } from './errors.mjs';
import { variantName } from './flows.mjs';
const named = (outcome, names) => names.has(outcome.storyId) || names.has(variantName(outcome));
const smokeOf = (outcomes, smoke) => outcomes.filter((outcome) => named(outcome, new Set(smoke)));
/** The first of the requirements the variant has, or undefined. */
const needs = (outcome, without) => without.find((kind) => outcome.plan?.requirements.some((need) => need.kind === kind));
/**
 * One part of the run. The variants with a plan are dealt out in turn by name, so every
 * machine makes the same parts from the same stories; the rest, which no run plays, are
 * counted by the first part alone.
 */
const partOf = (outcomes, { index, total }) => {
    const planned = outcomes
        .filter((outcome) => outcome.plan !== null)
        .toSorted((a, b) => (variantName(a) < variantName(b) ? -1 : 1));
    const mine = new Set(planned.filter((_, at) => at % total === index - 1));
    return outcomes.filter((outcome) => (outcome.plan === null ? index === 1 : mine.has(outcome)));
};
export const selectRun = (outcomes, { smoke, without, shard, affected }) => {
    const wanted = smoke === null ? outcomes : smokeOf(outcomes, smoke);
    // What has no plan is not played either way; it stays, to be counted.
    const isAsked = (outcome) => outcome.plan === null || (affected?.has(variantName(outcome)) ?? true);
    const leftOut = {};
    const kept = wanted.filter((outcome) => {
        const kind = needs(outcome, without);
        if (kind !== undefined && isAsked(outcome))
            leftOut[kind] = (leftOut[kind] ?? 0) + 1;
        return kind === undefined;
    });
    // Dealt out before the change has a say: machines may have compared with different records,
    // and a story whose part depended on that could be in none of theirs.
    const part = shard === null ? kept : partOf(kept, shard);
    return { outcomes: part.filter(isAsked), leftOut };
};
/**
 * Fails on a name in the smoke set that no story has, or whose story cannot run: a set that
 * shrinks unseen proves less.
 */
export const checkSmoke = (outcomes, smoke) => {
    const names = new Set(outcomes.flatMap((outcome) => [outcome.storyId, variantName(outcome)]));
    const gone = smoke.filter((name) => !names.has(name));
    if (gone.length > 0)
        fail('config', `contract.smoke names no story: ${gone.join(', ')}`);
    const ready = outcomes.filter(({ status }) => status.kind === 'ready');
    const idle = smoke.filter((name) => !ready.some((outcome) => named(outcome, new Set([name]))));
    if (idle.length > 0)
        fail('config', `contract.smoke names a story that cannot run: ${idle.join(', ')}`);
};
/** Fails on a requirement no story has: misspelt, it would leave out nothing and say nothing. */
export const checkWithout = (outcomes, without) => {
    const unknown = without.filter((kind) => !outcomes.some((outcome) => needs(outcome, [kind]) !== undefined));
    if (unknown.length > 0)
        fail('config', `--without: no story needs ${unknown.join(', ')}`);
};
