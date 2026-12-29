/*
 * Where the app keeps things: AsyncStorage, the keychain, the older secure key store and the
 * clipboard, each as the app meets it.
 */
import { Platform } from 'react-native';
import { killApp, phone } from '../../../src/jest/phone/phone';
import { outcome, outOfTheBox, startWith } from '../../../src/jest/phone/testing';

/** An iPhone has a keychain of its own for what goes to the cloud. */
const apart = Platform.OS === 'ios';
const ASYNC_STORAGE = '@react-native-async-storage/async-storage';
const asyncStorage = () => startWith(ASYNC_STORAGE).default;

beforeEach(outOfTheBox);

describe('AsyncStorage', () => {
  it('gives back what was stored, and null for what was not', async () => {
    const storage = asyncStorage();
    expect(await storage.getItem('key')).toBeNull();
    await storage.setItem('key', 'value');
    expect(await storage.getItem('key')).toBe('value');
    await storage.removeItem('key');
    expect(await storage.getItem('key')).toBeNull();
  });

  it('takes and gives several at once', async () => {
    const storage = asyncStorage();
    await storage.setMany({ one: '1', two: '2', three: '3' });
    expect(await storage.getMany(['one', 'none'])).toEqual({ one: '1', none: null });
    await storage.removeMany(['one', 'two']);
    expect(await storage.getAllKeys()).toEqual(['three']);
    await storage.clear();
    expect(await storage.getAllKeys()).toEqual([]);
  });

  it('has a store of its own for each database the app names, beside the one it always had', async () => {
    const open = () => {
      const { createAsyncStorage, default: always } = startWith(ASYNC_STORAGE);
      return { always, one: createAsyncStorage('one'), two: createAsyncStorage('two') };
    };
    const before = open();
    await before.always.setItem('key', 'always');
    await before.one.setItem('key', 'one');
    expect(await before.two.getItem('key')).toBeNull();
    await before.two.clear();
    killApp();
    const { always, one, two } = open();
    expect(await Promise.all([always, one, two].map((each) => each.getItem('key')))).toEqual([
      'always',
      'one',
      null,
    ]);
    outOfTheBox();
    expect(await open().one.getItem('key')).toBeNull();
  });

  it('takes text alone, as the phone’s side of it does', async () => {
    const storage = asyncStorage();
    await expect(storage.setItem('key', 7)).rejects.toThrow('key: a string is needed, not number');
    await expect(storage.setMany({ good: 'text', key: null })).rejects.toThrow(
      'key: a string is needed, not object',
    );
    expect(await storage.getAllKeys()).toEqual([]);
  });

  it('is there again after the app was started anew', async () => {
    await asyncStorage().setItem('key', 'value');
    killApp();
    expect(await asyncStorage().getItem('key')).toBe('value');
  });

  it('neither answers nor changes for an app that was killed', async () => {
    const storage = asyncStorage();
    await storage.setItem('key', 'value');
    killApp();
    expect(await outcome(storage.getItem('key'))).toBe('nothing');
    expect(await outcome(storage.setItem('key', 'too late'))).toBe('nothing');
    expect(phone().storage.get('key')).toBe('value');
  });

  it('fails by name on what is not simulated', () => {
    expect(() => asyncStorage().multiMerge).toThrow('async-storage.multiMerge is not simulated');
    expect(() => startWith(ASYNC_STORAGE).useAsyncStorage).toThrow('is not simulated');
  });
});

describe('the keychain', () => {
  const keychain = () => startWith('react-native-keychain');

  it('keeps a name and password for each service, one for the app when none is named', async () => {
    const library = keychain();
    expect(await library.getGenericPassword()).toBe(false);
    await library.setGenericPassword('ann', 'one');
    await library.setGenericPassword('bob', 'two', { service: 'other' });
    expect(await library.getGenericPassword()).toEqual({
      service: 'default',
      storage: 'keychain',
      username: 'ann',
      password: 'one',
    });
    // The library takes a service by its name alone too.
    expect(await library.getGenericPassword('other')).toMatchObject({ username: 'bob' });
    expect(await library.hasGenericPassword({ service: 'other' })).toBe(true);
  });

  it('remembers when an entry may be read', async () => {
    const library = keychain();
    const accessible = library.ACCESSIBLE.WHEN_UNLOCKED_THIS_DEVICE_ONLY;
    await library.setGenericPassword('ann', 'one', { accessible });
    expect(phone().keychain.get('default')?.accessible).toBe(
      'AccessibleWhenUnlockedThisDeviceOnly',
    );
  });

  it('forgets a service without touching the others', async () => {
    const library = keychain();
    await library.setGenericPassword('ann', 'one', 'first');
    await library.setGenericPassword('bob', 'two', 'second');
    expect(await library.resetGenericPassword({ service: 'first' })).toBe(true);
    expect(await library.hasGenericPassword('first')).toBe(false);
    expect(await library.hasGenericPassword('second')).toBe(true);
  });

  it('keeps a password for each server, apart from a service of that name', async () => {
    const library = keychain();
    await library.setInternetCredentials('shop.example', 'ann', 'one');
    expect(await library.getInternetCredentials('shop.example')).toEqual({
      // An iPhone names it a server (RNKeychainManager.mm), Android a service (KeychainModule.kt).
      [apart ? 'server' : 'service']: 'shop.example',
      storage: 'keychain',
      username: 'ann',
      password: 'one',
    });
    expect(await library.hasInternetCredentials('shop.example')).toBe(true);
    expect(await library.hasGenericPassword('shop.example')).toBe(false);
  });

  it('forgets a server by its name, or by the options that name it', async () => {
    const library = keychain();
    for (const named of ['shop.example', { server: 'shop.example' }]) {
      await library.setInternetCredentials('shop.example', 'ann', 'one');
      expect(await library.hasInternetCredentials(named)).toBe(true);
      expect(await library.resetInternetCredentials(named)).toBe(true);
      expect(await library.hasInternetCredentials('shop.example')).toBe(false);
    }
  });

  it(`${apart ? 'keeps a cloud item apart from a local one' : 'has one item for both, cloud or not'} on ${Platform.OS}`, async () => {
    const library = keychain();
    await library.setInternetCredentials('shop.example', 'ann', 'one', { cloudSync: true });
    expect(await library.hasInternetCredentials('shop.example')).toBe(!apart);
    expect(await library.getInternetCredentials('shop.example', { cloudSync: true })).toMatchObject(
      {
        username: 'ann',
      },
    );
    const inCloud = { server: 'shop.example', cloudSync: true };
    expect(await library.hasInternetCredentials(inCloud)).toBe(true);
    // Forgetting the local one leaves the cloud's, where there are two.
    await library.resetInternetCredentials('shop.example');
    expect(await library.hasInternetCredentials(inCloud)).toBe(apart);
    await library.resetInternetCredentials(inCloud);
    expect(await library.hasInternetCredentials(inCloud)).toBe(false);
  });

  it(`${apart ? 'keeps a service’s cloud item apart too' : 'has one item for a service, cloud or not'} on ${Platform.OS}`, async () => {
    const library = keychain();
    const inCloud = { service: 'login', cloudSync: true };
    await library.setGenericPassword('ann', 'cloud', inCloud);
    expect(await library.hasGenericPassword('login')).toBe(!apart);
    expect(await library.getGenericPassword(inCloud)).toMatchObject({
      service: 'login',
      password: 'cloud',
    });
    await library.resetGenericPassword('login');
    expect(await library.hasGenericPassword(inCloud)).toBe(apart);
  });

  it('is reached by name and by its default export alike', async () => {
    const library = keychain();
    await library.default.setGenericPassword('ann', 'one');
    expect(await library.hasGenericPassword()).toBe(true);
  });

  it('fails by name on what is not simulated', () => {
    expect(() => keychain().requestSharedWebCredentials).toThrow('is not simulated');
    expect(() => keychain().default.requestSharedWebCredentials).toThrow('is not simulated');
  });
});

describe('the secure key store', () => {
  const store = () => startWith('react-native-secure-key-store').default;

  it('gives back what was stored, across starts of the app', async () => {
    expect(store().setResetOnAppUninstallTo(false)).toBe(true);
    await store().set('pin', '1234', {});
    killApp();
    expect(await store().get('pin')).toBe('1234');
  });

  it('fails with the library’s 404 for a key it does not have', async () => {
    await store().set('pin', '1234', {});
    await store().remove('pin');
    await expect(store().get('pin')).rejects.toMatchObject({ code: '404' });
  });
});

describe('the clipboard', () => {
  const clipboard = () => startWith('@react-native-clipboard/clipboard').default;

  it('holds what was copied last, whichever start of the app copied it', async () => {
    expect(await clipboard().hasString()).toBe(false);
    clipboard().setString('copied');
    killApp();
    expect(await clipboard().hasString()).toBe(true);
    expect(await clipboard().getString()).toBe('copied');
  });
});

describe('what a killed app left running', () => {
  it('neither reads nor changes the keychain, the key store and the clipboard', async () => {
    const start = () => ({
      keychain: startWith('react-native-keychain'),
      keys: startWith('react-native-secure-key-store').default,
      clipboard: startWith('@react-native-clipboard/clipboard').default,
    });
    const old = start();
    await old.keychain.setGenericPassword('user', 'secret');
    await old.keys.set('pin', '1234');
    old.clipboard.setString('copied');
    killApp();

    old.clipboard.setString('too late');
    for (const call of [
      old.keychain.setGenericPassword('user', 'too late'),
      old.keychain.default.resetGenericPassword(),
      old.keys.set('pin', 'too late'),
      old.clipboard.getString(),
    ])
      expect(await outcome(call)).toBe('nothing');

    const now = start();
    expect(await now.keychain.getGenericPassword()).toMatchObject({ password: 'secret' });
    expect(await now.keys.get('pin')).toBe('1234');
    expect(await now.clipboard.getString()).toBe('copied');
  });
});
