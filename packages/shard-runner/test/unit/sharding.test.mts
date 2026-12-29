import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import {
  type DiscoveredFlow,
  discoverFlows,
  filterFlows,
  planShards,
  type SliceBy,
  sliceKeyOf,
} from '../../src/sharding.mts';
import { flowAt } from '../support.mts';

const FLOWS = [
  flowAt('custodial/home/h1.yaml'),
  flowAt('custodial/home/h2.yaml'),
  flowAt('custodial/send/s1.yaml', 'g2'),
  flowAt('non-custodial/home/h1.yaml'),
];

/** A flow without tags, as discoverFlows reads it. */
const untagged = (file: string, [id, namespace, area]: readonly [string, string, string]) => ({
  path: file,
  id,
  namespace,
  area,
  group: area,
  tags: [],
});

describe('discoverFlows', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'shard-runner-flows-'));
  after(() => rmSync(root, { recursive: true, force: true }));

  /** The flows of a directory of its own, holding FILES. */
  const discover = (name: string, files: Record<string, string>): DiscoveredFlow[] => {
    const directory = path.join(root, name);
    for (const [file, text] of Object.entries(files)) {
      const target = path.join(directory, file);
      mkdirSync(path.dirname(target), { recursive: true });
      writeFileSync(target, text);
    }
    return discoverFlows(directory);
  };

  it('reads namespaced, flat and top-level flows, in order, and nothing else', () => {
    const flow = 'appId: com.example\n---\n- launchApp\n';
    const flows = discover('layouts', {
      'config.yaml': 'flows:\n  - "**"\n',
      'notes.txt': 'ignore',
      'top-001--root.yaml': flow,
      'flat/flat-001--one--two.yaml': flow,
      'custodial/settings/settings-001.yaml': flow,
      'custodial/home/deeper/home-001--open.yaml': flow,
    });
    assert.deepEqual(flows, [
      untagged('custodial/home/deeper/home-001--open.yaml', ['home-001', 'custodial', 'home']),
      untagged('custodial/settings/settings-001.yaml', ['settings-001', 'custodial', 'settings']),
      untagged('flat/flat-001--one--two.yaml', ['flat-001', 'default', 'flat']),
      untagged('top-001--root.yaml', ['top-001', 'default', 'default']),
    ]);
  });

  it("takes the tags from the flow's header alone, and the group from its group tag", () => {
    const header = ['tags:', '  - story', '  - "group:balances"', "  - 'home'", 'env:', '  - no'];
    const flow = ['appId: com.example', ...header, '---', 'tags:', '  - body', ''];
    const files = { 'a/home/unix.yaml': flow.join('\n'), 'a/home/windows.yaml': flow.join('\r\n') };
    for (const found of discover('tags', files)) {
      assert.deepEqual(found.tags, ['story', 'group:balances', 'home'], found.path);
      assert.equal(found.group, 'balances', found.path);
    }
  });

  it('reads the header of a flow that opens with a separator, and of one that has no other', () => {
    const files = {
      'a/b/opens.yaml': '---\ntags:\n  - story\n---\n- tapOn: x\n',
      'a/b/zero.yaml': '',
    };
    assert.deepEqual(
      discover('separators', files).map((flow) => flow.tags),
      [['story'], []],
    );
  });
});

describe('sliceKeyOf', () => {
  it('names the slice for each dimension, by family unless told', () => {
    const flow = flowAt('custodial/home/home-001.yaml', 'modals');
    assert.equal(sliceKeyOf(flow, 'namespace'), 'custodial');
    assert.equal(sliceKeyOf(flow, 'area'), 'home');
    assert.equal(sliceKeyOf(flow, 'group'), 'modals');
    assert.equal(sliceKeyOf(flow, 'family'), 'custodial/home');
    assert.equal(sliceKeyOf(flow), 'custodial/home');
  });

  it('refuses a dimension it does not know, naming those it does', () => {
    assert.throws(
      () => sliceKeyOf(flowAt('a/b/c.yaml'), 'path' as SliceBy),
      /Unsupported slice dimension "path"\. Expected one of: namespace, area, group, family$/,
    );
  });
});

describe('filterFlows', () => {
  const ids = (filter?: Parameters<typeof filterFlows>[1]) =>
    filterFlows(FLOWS, filter).map((flow) => flow.path);
  const all = FLOWS.map((flow) => flow.path);

  it('keeps the flows that match every filter given; an empty one filters nothing', () => {
    assert.deepEqual(ids(), all);
    assert.deepEqual(ids({ namespaces: [], areas: [], groups: [], ids: [] }), all);
    assert.deepEqual(ids({ namespaces: ['custodial'] }), all.slice(0, 3));
    assert.deepEqual(ids({ areas: ['send'] }), ['custodial/send/s1.yaml']);
    assert.deepEqual(ids({ groups: ['g2'] }), ['custodial/send/s1.yaml']);
    assert.deepEqual(ids({ ids: ['h2', 's1'] }), all.slice(1, 3));
    assert.deepEqual(ids({ namespaces: ['non-custodial'], areas: ['home'] }), all.slice(3));
  });
});

const plan = (...options: [Parameters<typeof planShards>[1]?]) =>
  planShards(FLOWS, ...options).map(({ id, index, slices, weight }) => ({
    id,
    index,
    slices,
    weight,
  }));

describe('planShards', () => {
  it('puts the heaviest slices first, each on the lightest shard, and keeps a slice whole', () => {
    assert.deepEqual(plan({ shards: 2, weights: { 'custodial/send/s1.yaml': 5 } }), [
      { id: 'shard-1', index: 0, slices: ['custodial/send'], weight: 5 },
      { id: 'shard-2', index: 1, slices: ['custodial/home', 'non-custodial/home'], weight: 3 },
    ]);
    const [, second] = planShards(FLOWS, { shards: 2, weights: { 'custodial/send/s1.yaml': 5 } });
    assert.deepEqual(second?.flows, [FLOWS[0], FLOWS[1], FLOWS[3]]);
  });

  it('plans one shard by family unless told, and never more shards than slices', () => {
    const slices = ['custodial/home', 'custodial/send', 'non-custodial/home'];
    assert.deepEqual(plan(), [{ id: 'shard-1', index: 0, slices, weight: 4 }]);
    assert.equal(plan({ by: 'namespace', shards: 8 }).length, 2);
    assert.deepEqual(planShards([], { shards: 4 }), []);
  });

  it('plans only the flows the filter keeps', () => {
    const [only, ...rest] = plan({ shards: 4, filter: { areas: ['send'] } });
    assert.deepEqual(only?.slices, ['custodial/send']);
    assert.deepEqual(rest, []);
  });

  it('refuses a number of shards that is not a positive integer', () => {
    for (const shards of [0, 1.5, Number.NaN]) {
      assert.throws(
        () => plan({ shards }),
        new Error(`shards must be a positive integer, got ${shards}`),
      );
    }
  });
});
