import { variantNamespaces } from '../domain/classify.mjs';
import { flowName } from '../domain/flows.mjs';
import { noShotRequirements } from '../domain/no-shot-rules.mjs';
import { uniqueRequirements } from '../domain/requirements.mjs';
import { describePending } from '../domain/resolution.mjs';
import { staleReason } from '../domain/review.mjs';
import { withSetup } from '../domain/setup.mjs';
import { resolvedStatus } from '../domain/status.mjs';
import { effectiveKeywords } from '../domain/step-definition.mjs';
/** Every flow starts the app from a clean state, unless its plan starts it itself. */
const LAUNCH = { kind: 'launch', clearState: true };
const withLaunch = (actions) => actions[0]?.kind === 'launch' ? actions : [LAUNCH, ...actions];
const pendingStatus = (steps) => {
    const [first] = steps;
    if (first === undefined)
        return { kind: 'pending', reason: 'no resolver has a plan for it' };
    const more = steps.length > 1 ? ` (and ${steps.length - 1} more)` : '';
    return { kind: 'pending', reason: `${describePending(first)}${more}` };
};
/** What the variant's plan and outcome share. */
const baseOf = ({ story, scenario, variant }) => ({
    storyId: story.entry.id,
    area: story.entry.area,
    namespace: variant.namespace,
    scenario: scenario.name,
    slug: scenario.slug,
    fixture: variant.fixture,
});
const heldForReview = (context, stale) => ({
    ...baseOf(context),
    classifiedBy: context.classification.by,
    status: { kind: 'needs-review', reason: staleReason(stale) },
    plan: null,
    pending: [],
    by: null,
    stale,
});
const outcomeOf = (deps, context, resolution) => {
    if (resolution.kind === 'stale')
        return heldForReview(context, resolution.stale);
    const base = { ...baseOf(context), classifiedBy: context.classification.by, stale: null };
    if (resolution.kind !== 'resolved') {
        const pending = resolution.kind === 'pending' ? resolution.steps : [];
        return { ...base, status: pendingStatus(pending), plan: null, pending, by: null };
    }
    const requirements = uniqueRequirements([
        ...resolution.requirements,
        ...context.variant.requirements,
        ...noShotRequirements(context.story.entry.noShot, deps.noShotRules),
    ]);
    const plan = {
        ...baseOf(context),
        scenarioHash: context.scenario.hash,
        actions: withSetup(withLaunch(resolution.actions), context.variant.fixture),
        requirements,
    };
    const status = resolvedStatus(requirements, deps.platform, deps.available);
    return { ...base, status, plan, pending: [], by: resolution.by };
};
/** What a namespace rule or reviewer reads a scenario by. */
export const factsOf = (story, scenario) => {
    const keywords = effectiveKeywords(scenario.steps);
    return {
        key: flowName(story.entry.id, scenario.slug),
        hash: scenario.hash,
        area: story.entry.area,
        tags: [...story.tags, ...(scenario.tags ?? [])],
        feature: story.feature,
        scenario: scenario.name,
        givens: scenario.steps
            .filter((_, index) => keywords[index] === 'Given')
            .map((step) => step.text),
    };
};
/** A scenario that breaks the consumer's rules for stories: no plan, the reason said. */
const invalidOutcome = (context, reason) => ({
    ...baseOf(context),
    classifiedBy: context.classification.by,
    status: { kind: 'invalid', reason },
    plan: null,
    pending: [],
    by: null,
    stale: null,
});
const resolveVariant = async (deps, context) => {
    const invalid = deps.invalid(context.scenario, context.classification);
    if (invalid !== null)
        return invalidOutcome(context, invalid);
    const { stale } = context.classification;
    if (stale !== null)
        return heldForReview(context, stale);
    const resolution = await deps.resolver.resolve({
        storyId: context.story.entry.id,
        slug: context.scenario.slug,
        namespace: context.variant.namespace,
        scenario: context.scenario,
    });
    return outcomeOf(deps, context, resolution);
};
const resolveOne = (deps, story, scenario) => {
    const classification = deps.classify(factsOf(story, scenario));
    return variantNamespaces(classification).map((namespace) => resolveVariant(deps, { story, scenario, classification, variant: deps.variant(namespace) }));
};
/** Every variant of every scenario, in order: a scenario's variants in its namespaces' order. */
export const resolvePlans = (deps, stories) => Promise.all(stories.flatMap((story) => story.scenarios.flatMap((scenario) => resolveOne(deps, story, scenario))));
/** The plans of the variants that have one, in order. */
export const plansOf = (outcomes) => outcomes.flatMap((outcome) => (outcome.plan === null ? [] : [outcome.plan]));
