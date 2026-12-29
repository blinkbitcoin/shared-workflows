import assert from 'node:assert/strict';
import { it } from 'node:test';

// An app's step-library tests read its fixture flows in plain Node, where an import without its
// file's extension is not found. Jest and the type checker both let one through. By the package's
// own name, so what loads is what an app loads: the built file its `exports` names.
it('reads fixture flows in plain Node too', async () => {
  const { runFlowFile } = await import('@blinkbitcoin/story-contract/jest/flow');
  assert.equal(typeof runFlowFile, 'function');
});
