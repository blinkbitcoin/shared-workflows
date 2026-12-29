import assert from 'node:assert/strict';
import storage, { createAsyncStorage } from '../../../src/web-app/phone/async-storage.ts';
import secure from '../../../src/web-app/phone/secure-key-store.ts';

beforeEach(() => localStorage.clear());

it('AsyncStorage keeps what the app stores, one by one or many at once', async () => {
  await storage.setItem('a', '1');
  await storage.setMany({ b: '2', c: '3' });
  assert.equal(await storage.getItem('a'), '1');
  assert.deepEqual(await storage.getMany(['b', 'none']), { b: '2', none: null });
  await storage.removeItem('a');
  await storage.removeMany(['b']);
  assert.deepEqual(await storage.getAllKeys(), ['c']);
  await storage.clear();
  assert.deepEqual(await storage.getAllKeys(), []);
});

it('AsyncStorage keeps each database of the app’s apart, by its name', async () => {
  const [one, other] = [createAsyncStorage('one'), createAsyncStorage('one:a')];
  await one.setItem('a:k', 'from one');
  await storage.setItem('k', 'from the app');
  assert.equal(await other.getItem('k'), null);
  await other.setItem('k', 'from the other');
  assert.deepEqual([await one.getAllKeys(), await storage.getAllKeys()], [['a:k'], ['k']]);
  await other.clear();
  assert.equal(await createAsyncStorage('one').getItem('a:k'), 'from one');
  assert.equal(await storage.getItem('k'), 'from the app');
});

it('the old key store keeps a key until it is removed, apart from AsyncStorage', async () => {
  await secure.set('pin', '1234');
  assert.equal(await secure.get('pin'), '1234');
  assert.equal(await storage.getItem('pin'), null);
  await secure.remove('pin');
  await assert.rejects(secure.get('pin'), { code: '404' });
  assert.equal(secure.setResetOnAppUninstallTo(), true);
});
