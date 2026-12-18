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

export const SLICE_BY: ReadonlySet<SliceBy>;
export function discoverFlows(flowsDir: string): DiscoveredFlow[];
export function sliceKeyOf(flow: DiscoveredFlow, by?: SliceBy): string;
export function filterFlows(flows: readonly DiscoveredFlow[], filter?: FlowFilter): DiscoveredFlow[];
export function planShards(
  flows: readonly DiscoveredFlow[],
  options?: {
    readonly by?: SliceBy;
    readonly shards?: number;
    readonly filter?: FlowFilter;
    readonly weights?: Readonly<Record<string, number>>;
  },
): Shard[];
