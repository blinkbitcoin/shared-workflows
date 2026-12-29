export type SliceBy = 'namespace' | 'area' | 'group' | 'family';
export type DiscoveredFlow = {
    readonly path: string;
    readonly id: string;
    readonly namespace: string;
    readonly area: string;
    readonly group: string;
    readonly tags: readonly string[];
};
export type FlowFilter = {
    readonly namespaces?: readonly string[];
    readonly areas?: readonly string[];
    readonly groups?: readonly string[];
    readonly ids?: readonly string[];
};
export type Shard = {
    readonly index: number;
    readonly id: string;
    readonly slices: readonly string[];
    readonly flows: readonly DiscoveredFlow[];
    readonly weight: number;
};
export type PlanOptions = {
    readonly by?: SliceBy;
    readonly shards?: number;
    readonly filter?: FlowFilter;
    /** How long a flow takes against the others, by its path; 1 for one not named. */
    readonly weights?: Readonly<Record<string, number>>;
};
/**
 * Valid slice dimensions for grouping user-story flows before bin-packing into shards.
 * - `namespace`: e.g. `custodial`, `non-custodial`, `logged-out`
 * - `area`: e.g. `home`, `send`, `settings`
 * - `group`: from a story's `@group:<name>` or Maestro tag `group:<name>` (falls back to `area`)
 * - `family`: `<namespace>/<area>` pair
 */
export declare const SLICE_BY: ReadonlySet<SliceBy>;
/**
 * Walks a compiled Maestro flows directory and returns normalized flow metadata.
 * Supports both `<namespace>/<area>/<flow>.yaml` and flat `<area>/<flow>.yaml` layouts.
 */
export declare const discoverFlows: (flowsDir: string) => DiscoveredFlow[];
/** Returns the slice key for a flow according to `by`. */
export declare const sliceKeyOf: (flow: DiscoveredFlow, by?: SliceBy) => string;
/** Filters discovered flows by optional namespace, area, group, or story id sets. */
export declare const filterFlows: (flows: readonly DiscoveredFlow[], filter?: FlowFilter) => DiscoveredFlow[];
/**
 * Groups flows into atomic slices by `by` (`namespace`, `area`, `group`, or `family`), then
 * bin-packs those slices across `shards` shards using longest-processing-time-first (LPT)
 * so every shard gets a balanced workload while keeping slices intact.
 */
export declare const planShards: (flows: readonly DiscoveredFlow[], options?: PlanOptions) => Shard[];
