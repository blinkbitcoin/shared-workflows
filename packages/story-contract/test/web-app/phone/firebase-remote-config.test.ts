import assert from 'node:assert/strict';
import { page } from '../page.ts';

page({ remoteConfig: { showsOffers: 'true' } });
const remote =
  require('../../../src/web-app/phone/firebase-remote-config.ts') as typeof import('../../../src/web-app/phone/firebase-remote-config.ts');

it('has the app’s defaults until a fetch, and the console’s values over them after it', async () => {
  const config = remote.getRemoteConfig();
  await remote.ensureInitialized();
  const value = (key: string) => remote.getValue(config, key);
  assert.equal(value('showsOffers').getSource(), 'static');
  assert.equal(value('showsOffers').asBoolean(), false);
  config.defaultConfig = { showsOffers: false, limit: 5 };
  assert.equal(value('showsOffers').asString(), 'false');
  assert.equal(value('limit').asNumber(), 5);
  assert.equal(value('nobody set it').asNumber(), 0);

  assert.equal(await remote.fetchAndActivate(), true);
  assert.equal(value('showsOffers').asBoolean(), true);
  assert.equal(value('showsOffers').getSource(), 'remote');
  assert.equal(value('limit').getSource(), 'default');
  assert.ok(config.fetchTimeMillis > 0);
});
