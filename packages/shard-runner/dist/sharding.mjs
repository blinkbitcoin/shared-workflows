import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
/**
 * Valid slice dimensions for grouping user-story flows before bin-packing into shards.
 * - `namespace`: e.g. `custodial`, `non-custodial`, `logged-out`
 * - `area`: e.g. `home`, `send`, `settings`
 * - `group`: from a story's `@group:<name>` or Maestro tag `group:<name>` (falls back to `area`)
 * - `family`: `<namespace>/<area>` pair
 */
export const SLICE_BY = new Set(['namespace', 'area', 'group', 'family']);
const FLOW_EXT = '.yaml';
const CONFIG_FILE = 'config.yaml';
const GROUP_TAG = 'group:';
/** Extracts `tags:` entries from a Maestro flow header (before `---`). */
const extractTags = (yamlText) => {
    const tags = [];
    let inTags = false;
    const [header = ''] = yamlText.split(/\r?\n---\r?\n/, 1);
    for (const line of header.split(/\r?\n/)) {
        const item = inTags ? line.match(/^\s+-\s+(.+?)\s*$/)?.[1] : undefined;
        if (item !== undefined)
            tags.push(item.replace(/^['"]|['"]$/g, ''));
        else if (/^\S/.test(line))
            inTags = /^tags\s*:/.test(line);
    }
    return tags;
};
/** Where a flow's directories put it: `<namespace>/<area>/`, a flat `<area>/`, or neither. */
const placeOf = (directories) => {
    const [first = 'default', second] = directories;
    return second === undefined
        ? { namespace: 'default', area: first }
        : { namespace: first, area: second };
};
const readFlow = (flowsDir, directories, name) => {
    const { namespace, area } = placeOf(directories);
    const tags = extractTags(readFileSync(path.join(flowsDir, ...directories, name), 'utf8'));
    const group = tags.find((tag) => tag.startsWith(GROUP_TAG))?.slice(GROUP_TAG.length) ?? area;
    const id = name.slice(0, -FLOW_EXT.length).replace(/--.*$/, '');
    return { path: [...directories, name].join('/'), id, namespace, area, group, tags };
};
const isFlow = (entry) => entry.name.endsWith(FLOW_EXT) && entry.name !== CONFIG_FILE;
/**
 * Walks a compiled Maestro flows directory and returns normalized flow metadata.
 * Supports both `<namespace>/<area>/<flow>.yaml` and flat `<area>/<flow>.yaml` layouts.
 */
export const discoverFlows = (flowsDir) => {
    const walk = (directories) => readdirSync(path.join(flowsDir, ...directories), { withFileTypes: true })
        .toSorted((a, b) => a.name.localeCompare(b.name))
        .flatMap((entry) => {
        if (entry.isDirectory())
            return walk([...directories, entry.name]);
        return isFlow(entry) ? [readFlow(flowsDir, directories, entry.name)] : [];
    });
    return walk([]);
};
/** Returns the slice key for a flow according to `by`. */
export const sliceKeyOf = (flow, by = 'family') => {
    if (!SLICE_BY.has(by)) {
        throw new Error(`Unsupported slice dimension "${by}". Expected one of: ${[...SLICE_BY].join(', ')}`);
    }
    return by === 'family' ? `${flow.namespace}/${flow.area}` : flow[by];
};
/** Whether a value is one of those asked for; asking for none allows every one. */
const allows = (wanted, value) => !wanted?.length || wanted.includes(value);
/** Filters discovered flows by optional namespace, area, group, or story id sets. */
export const filterFlows = (flows, filter = {}) => {
    return flows.filter((flow) => allows(filter.namespaces, flow.namespace) &&
        allows(filter.areas, flow.area) &&
        allows(filter.groups, flow.group) &&
        allows(filter.ids, flow.id));
};
/** The flows grouped by slice, the heaviest slice first. */
const slicesOf = (flows, by, weights) => [...Map.groupBy(flows, (flow) => sliceKeyOf(flow, by))]
    .map(([key, members]) => ({
    key,
    flows: members,
    weight: members.reduce((sum, flow) => sum + (weights[flow.path] ?? 1), 0),
}))
    .toSorted((a, b) => b.weight - a.weight || a.key.localeCompare(b.key));
/**
 * Groups flows into atomic slices by `by` (`namespace`, `area`, `group`, or `family`), then
 * bin-packs those slices across `shards` shards using longest-processing-time-first (LPT)
 * so every shard gets a balanced workload while keeping slices intact.
 */
export const planShards = (flows, options = {}) => {
    const { by = 'family', shards: requested = 1, weights = {} } = options;
    if (!Number.isInteger(requested) || requested < 1) {
        throw new Error(`shards must be a positive integer, got ${requested}`);
    }
    const slices = slicesOf(filterFlows(flows, options.filter), by, weights);
    const shards = Array.from({ length: Math.min(requested, slices.length) }, (_, index) => ({
        index,
        id: `shard-${index + 1}`,
        slices: [],
        flows: [],
        weight: 0,
    }));
    for (const slice of slices) {
        const lightest = shards.reduce((least, shard) => (shard.weight < least.weight ? shard : least));
        lightest.slices.push(slice.key);
        lightest.flows.push(...slice.flows);
        lightest.weight += slice.weight;
    }
    return shards;
};
