import type { ExecutionPlan } from './ir.mts';
export declare const REPORT_FILES: {
    readonly json: 'status.json';
    readonly status: 'status.md';
    readonly pending: 'pending-steps.md';
    /** Written by `refresh` alone: what the last refresh brought. */
    readonly refresh: 'refresh.md';
};
export declare const flowName: (storyId: string, slug: string) => string;
/** A scenario variant by name: its flow under its namespace (`custodial/send-001--pay`). */
export declare const variantName: (variant: {
    readonly namespace: string | null;
    readonly storyId: string;
    readonly slug: string;
}) => string;
/**
 * A flow's path in the flows directory, without the emitter's extension: under its area, and
 * that under its namespace when it has one.
 */
export declare const flowStem: (plan: Pick<ExecutionPlan, 'namespace' | 'area' | 'storyId' | 'slug'>) => string;
export declare const overrideFile: (storyId: string, slug: string) => string;
/** The slugs of a story's scenarios, in order; a name with no letters takes its position. */
export declare const scenarioSlugs: (storyId: string, names: readonly string[]) => string[];
/** What part of the flows directory a compile limited to an area or a story may touch. */
export type FlowScope = {
    readonly area: string | null;
    readonly storyId: string | null;
};
export declare const ALL_FLOWS: FlowScope;
/**
 * Whether a compile in the scope owns the path: a flow of its area (the folder the flow sits
 * in, under a namespace or not) and story. Top-level files (a config) are shared.
 */
export declare const inScope: (scope: FlowScope, path: string) => boolean;
