// lib/index.mjs: the package's main entry, which re-exports each module's API.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as entry from './lib/index.mjs';
import * as orchestrator from './lib/orchestrator.mjs';
import * as provider from './lib/provider.mjs';
import * as local from './lib/providers/local.mjs';
import * as namespace from './lib/providers/namespace.mjs';
import * as sharding from './lib/sharding.mjs';

test('the entry exports exactly the modules\' API, each the module\'s own binding', () => {
  const owners = {
    runShards: orchestrator,
    createProviderRegistry: provider,
    defaultExec: provider,
    createLocalProvider: local,
    createNamespaceProvider: namespace,
    discoverFlows: sharding,
    filterFlows: sharding,
    planShards: sharding,
    SLICE_BY: sharding,
    sliceKeyOf: sharding,
  };
  assert.deepEqual(Object.keys(entry).sort(), Object.keys(owners).sort());
  for (const [name, owner] of Object.entries(owners)) {
    assert.equal(entry[name], owner[name], `${name} is not ${Object.keys(owner).includes(name) ? 'the same binding' : 'exported'} by its module`);
  }
});
