import { fail } from './errors.mjs';
import { slugify } from './text.mjs';
/*
 * Where compiled flows, overrides and reports go, by name. A flow and an override share one
 * name per scenario, `<story id>--<scenario slug>`, so finding the override of a flow, or
 * the flow of a report line, needs no lookup. An emitter adds its own file extension.
 */
export const REPORT_FILES = {
    json: 'status.json',
    status: 'status.md',
    pending: 'pending-steps.md',
    /** Written by `refresh` alone: what the last refresh brought. */
    refresh: 'refresh.md',
};
export const flowName = (storyId, slug) => `${storyId}--${slug}`;
/** A scenario variant by name: its flow under its namespace (`custodial/send-001--pay`). */
export const variantName = (variant) => {
    const flow = flowName(variant.storyId, variant.slug);
    return variant.namespace === null ? flow : `${variant.namespace}/${flow}`;
};
/**
 * A flow's path in the flows directory, without the emitter's extension: under its area, and
 * that under its namespace when it has one.
 */
export const flowStem = (plan) => [plan.namespace, plan.area, flowName(plan.storyId, plan.slug)]
    .filter((part) => part !== null)
    .join('/');
export const overrideFile = (storyId, slug) => `${flowName(storyId, slug)}.yaml`;
/** The slugs of a story's scenarios, in order; a name with no letters takes its position. */
export const scenarioSlugs = (storyId, names) => {
    const slugs = names.map((name, index) => slugify(name) || `scenario-${index + 1}`);
    const twice = slugs.find((slug, index) => slugs.indexOf(slug) !== index);
    if (twice !== undefined)
        fail('duplicate-scenario', `${storyId} has two scenarios named "${twice}" once slugged`);
    return slugs;
};
export const ALL_FLOWS = { area: null, storyId: null };
/**
 * Whether a compile in the scope owns the path: a flow of its area (the folder the flow sits
 * in, under a namespace or not) and story. Top-level files (a config) are shared.
 */
export const inScope = (scope, path) => {
    const parts = path.split('/');
    const file = parts.at(-1);
    if (parts.length === 1)
        return true;
    return ((scope.area === null || parts.at(-2) === scope.area) &&
        (scope.storyId === null || file.startsWith(`${scope.storyId}--`)));
};
