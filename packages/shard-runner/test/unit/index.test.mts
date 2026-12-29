import assert from 'node:assert/strict';
import { it } from 'node:test';
import * as entry from '../../src/index.mts';
import * as orchestrator from '../../src/orchestrator.mts';
import * as provider from '../../src/provider.mts';
import * as local from '../../src/providers/local.mts';
import * as namespace from '../../src/providers/namespace.mts';
import * as sharding from '../../src/sharding.mts';

it("the main entry exports exactly the modules' API", () => {
  assert.deepEqual(
    { ...entry },
    {
      runShards: orchestrator.runShards,
      createProviderRegistry: provider.createProviderRegistry,
      defaultExec: provider.defaultExec,
      createLocalProvider: local.createLocalProvider,
      createNamespaceProvider: namespace.createNamespaceProvider,
      discoverFlows: sharding.discoverFlows,
      filterFlows: sharding.filterFlows,
      planShards: sharding.planShards,
      SLICE_BY: sharding.SLICE_BY,
      sliceKeyOf: sharding.sliceKeyOf,
    },
  );
});
