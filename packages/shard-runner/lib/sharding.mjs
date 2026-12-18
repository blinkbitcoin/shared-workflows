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

/** Extracts `tags:` entries from a Maestro flow header (before `---`). */
const extractTags = (yamlText) => {
  const header = yamlText.split(/\r?\n---\r?\n/)[0];
  const tags = [];
  let inTags = false;
  for (const rawLine of header.split(/\r?\n/)) {
    if (/^tags\s*:/.test(rawLine)) {
      inTags = true;
      continue;
    }
    if (inTags) {
      const item = rawLine.match(/^\s+-\s+(.+?)\s*$/);
      if (item) {
        tags.push(item[1].replace(/^['"]|['"]$/g, ''));
      } else if (/^\S/.test(rawLine)) {
        inTags = false;
      }
    }
  }
  return tags;
};

/**
 * Walks a compiled Maestro flows directory and returns normalized flow metadata.
 * Supports both `<namespace>/<area>/<flow>.yaml` and flat `<area>/<flow>.yaml` layouts.
 */
export const discoverFlows = (flowsDir) => {
  const flows = [];
  const walk = (dir, relParts) => {
    const entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
      a.name.localeCompare(b.name),
    );
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full, [...relParts, entry.name]);
        continue;
      }
      if (!entry.name.endsWith(FLOW_EXT) || entry.name === CONFIG_FILE) continue;
      const relPath = [...relParts, entry.name].join('/');
      const namespace = relParts.length >= 2 ? relParts[0] : 'default';
      const area = relParts.length >= 2 ? relParts[1] : (relParts[0] ?? 'default');
      const stem = entry.name.slice(0, -FLOW_EXT.length);
      const id = stem.split('--')[0];
      const tags = extractTags(readFileSync(full, 'utf8'));
      const groupTag = tags.find((t) => t.startsWith('group:'));
      const group = groupTag ? groupTag.slice('group:'.length) : area;
      flows.push({ path: relPath, id, namespace, area, group, tags });
    }
  };
  walk(flowsDir, []);
  return flows;
};

/** Returns the slice key for a flow according to `by`. */
export const sliceKeyOf = (flow, by = 'family') => {
  if (!SLICE_BY.has(by)) {
    throw new Error(`Unsupported slice dimension "${by}". Expected one of: ${[...SLICE_BY].join(', ')}`);
  }
  if (by === 'namespace') return flow.namespace;
  if (by === 'area') return flow.area;
  if (by === 'group') return flow.group;
  return `${flow.namespace}/${flow.area}`;
};

/** Filters discovered flows by optional namespace, area, group, or story id sets. */
export const filterFlows = (flows, filter = {}) => {
  const namespaces = filter.namespaces?.length ? new Set(filter.namespaces) : null;
  const areas = filter.areas?.length ? new Set(filter.areas) : null;
  const groups = filter.groups?.length ? new Set(filter.groups) : null;
  const ids = filter.ids?.length ? new Set(filter.ids) : null;
  return flows.filter(
    (flow) =>
      (!namespaces || namespaces.has(flow.namespace)) &&
      (!areas || areas.has(flow.area)) &&
      (!groups || groups.has(flow.group)) &&
      (!ids || ids.has(flow.id)),
  );
};

/**
 * Groups flows into atomic slices by `by` (`namespace`, `area`, `group`, or `family`), then
 * bin-packs those slices across `shardCount` shards using longest-processing-time-first (LPT)
 * so every shard gets a balanced workload while keeping slices intact.
 */
export const planShards = (flows, options = {}) => {
  const by = options.by ?? 'family';
  const requested = options.shards ?? 1;
  if (!Number.isInteger(requested) || requested < 1) {
    throw new Error(`shards must be a positive integer, got ${requested}`);
  }
  const filtered = filterFlows(flows, options.filter);
  const weights = options.weights ?? {};
  const bySlice = new Map();
  for (const flow of filtered) {
    const key = sliceKeyOf(flow, by);
    let bucket = bySlice.get(key);
    if (!bucket) {
      bucket = { key, flows: [], weight: 0 };
      bySlice.set(key, bucket);
    }
    bucket.flows.push(flow);
    bucket.weight += weights[flow.path] ?? 1;
  }

  const slices = [...bySlice.values()].sort(
    (a, b) => b.weight - a.weight || a.key.localeCompare(b.key),
  );
  const count = Math.min(requested, Math.max(slices.length, 0));
  const shards = Array.from({ length: count }, (_, index) => ({
    index,
    id: `shard-${index + 1}`,
    slices: [],
    flows: [],
    weight: 0,
  }));

  for (const slice of slices) {
    let lightest = shards[0];
    for (const candidate of shards) {
      if (candidate.weight < lightest.weight) lightest = candidate;
    }
    lightest.slices.push(slice.key);
    lightest.flows.push(...slice.flows);
    lightest.weight += slice.weight;
  }

  return shards;
};
