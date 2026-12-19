import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { discoverFlows, filterFlows, planShards, sliceKeyOf } from './lib/sharding.mjs';

const mkFlow = (dir, rel, tags = []) => {
  const full = path.join(dir, rel);
  mkdirSync(path.dirname(full), { recursive: true });
  const tagBlock = tags.length ? `tags:\n${tags.map((t) => `  - ${t}`).join('\n')}\n` : '';
  writeFileSync(full, `appId: com.example\n${tagBlock}name: test\n---\n- launchApp\n`);
};

describe('sharding', () => {
  it('discovers namespaced and flat flows, parses group tags, and skips config.yaml', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'odr-shard-'));
    try {
      writeFileSync(path.join(root, 'config.yaml'), 'flows:\n  - "**"\n');
      writeFileSync(path.join(root, 'notes.txt'), 'ignore');
      mkFlow(root, 'custodial/home/home-001--open.yaml', ['story', 'group:balances', "'home'"]);
      mkFlow(root, 'custodial/settings/settings-001--open.yaml', ['story']);
      mkFlow(root, 'non-custodial/home/home-001--open.yaml', ['story', 'group:balances']);
      mkFlow(root, 'flat/flat-001--one.yaml');
      mkFlow(root, 'top-001--root.yaml');

      const flows = discoverFlows(root);
      assert.equal(flows.length, 5);
      const home = flows.find((f) => f.path === 'custodial/home/home-001--open.yaml');
      assert.equal(home.id, 'home-001');
      assert.equal(home.namespace, 'custodial');
      assert.equal(home.area, 'home');
      assert.equal(home.group, 'balances');
      assert.deepEqual(home.tags, ['story', 'group:balances', 'home']);

      const settings = flows.find((f) => f.path === 'custodial/settings/settings-001--open.yaml');
      assert.equal(settings.group, 'settings');

      const flat = flows.find((f) => f.path === 'flat/flat-001--one.yaml');
      assert.equal(flat.namespace, 'default');
      assert.equal(flat.area, 'flat');

      const top = flows.find((f) => f.path === 'top-001--root.yaml');
      assert.equal(top.namespace, 'default');
      assert.equal(top.area, 'default');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('computes slice keys for namespace, area, group, family and rejects unknown dimensions', () => {
    const flow = {
      path: 'custodial/home/home-001.yaml',
      id: 'home-001',
      namespace: 'custodial',
      area: 'home',
      group: 'modals',
      tags: [],
    };
    assert.equal(sliceKeyOf(flow, 'namespace'), 'custodial');
    assert.equal(sliceKeyOf(flow, 'area'), 'home');
    assert.equal(sliceKeyOf(flow, 'group'), 'modals');
    assert.equal(sliceKeyOf(flow, 'family'), 'custodial/home');
    assert.equal(sliceKeyOf(flow), 'custodial/home');
    assert.throws(() => sliceKeyOf(flow, 'bogus'), /Unsupported slice dimension/);
  });

  it('filters flows and bin-packs weighted slices evenly across shards', () => {
    const flows = [
      { path: 'custodial/home/h1.yaml', id: 'h1', namespace: 'custodial', area: 'home', group: 'g1', tags: [] },
      { path: 'custodial/home/h2.yaml', id: 'h2', namespace: 'custodial', area: 'home', group: 'g1', tags: [] },
      { path: 'custodial/send/s1.yaml', id: 's1', namespace: 'custodial', area: 'send', group: 'g2', tags: [] },
      { path: 'non-custodial/home/h1.yaml', id: 'h1', namespace: 'non-custodial', area: 'home', group: 'g1', tags: [] },
    ];

    assert.equal(filterFlows(flows, { namespaces: ['custodial'] }).length, 3);
    assert.equal(filterFlows(flows, { areas: ['send'] }).length, 1);
    assert.equal(filterFlows(flows, { groups: ['g1'] }).length, 3);
    assert.equal(filterFlows(flows, { ids: ['s1'] }).length, 1);

    const shards = planShards(flows, {
      by: 'family',
      shards: 2,
      weights: { 'custodial/send/s1.yaml': 5 },
    });
    assert.equal(shards.length, 2);
    assert.deepEqual(shards[0].slices, ['custodial/send']);
    assert.equal(shards[0].weight, 5);
    assert.deepEqual(shards[1].slices, ['custodial/home', 'non-custodial/home']);
    assert.equal(shards[1].weight, 3);

    // Defaults and empty flow set
    assert.equal(planShards([]).length, 0);
    assert.equal(planShards(flows).length, 1);
    assert.throws(() => planShards(flows, { shards: 0 }), /positive integer/);
    assert.throws(() => planShards(flows, { shards: 1.5 }), /positive integer/);
  });
});
