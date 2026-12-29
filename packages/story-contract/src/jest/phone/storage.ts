// The phone's stores: app storage, the keychain, the older secure key store, the clipboard.
import { type KeychainEntry, phone, strict, whileAlive } from './phone';

/** The phone's side of the library takes text and nothing else, for one entry or for many. */
const write = (store: Map<string, string>, values: Record<string, unknown>): void => {
  for (const [key, value] of Object.entries(values))
    if (typeof value !== 'string')
      throw new TypeError(`${key}: a string is needed, not ${typeof value}`);
  for (const [key, value] of Object.entries(values)) store.set(key, value as string);
};

const storageOn = (entries: () => Map<string, string>) =>
  strict(
    'async-storage',
    whileAlive({
      getItem: async (key: string) => entries().get(key) ?? null,
      setItem: async (key: string, value: string) => write(entries(), { [key]: value }),
      removeItem: async (key: string) => void entries().delete(key),
      getMany: async (keys: string[]) =>
        Object.fromEntries(keys.map((key) => [key, entries().get(key) ?? null])),
      setMany: async (values: Record<string, string>) => write(entries(), values),
      removeMany: async (keys: string[]) => {
        for (const key of keys) entries().delete(key);
      },
      getAllKeys: async () => [...entries().keys()],
      clear: async () => entries().clear(),
    }),
  );

/** A database by its name, made the first time it is opened. */
const database = (name: string): Map<string, string> => {
  const { databases } = phone();
  const store = databases.get(name) ?? new Map<string, string>();
  databases.set(name, store);
  return store;
};

export const asyncStorage = strict('async-storage', {
  __esModule: true,
  // The one store the library had before an app could name its databases.
  default: storageOn(() => phone().storage),
  createAsyncStorage: (name: string) => storageOn(() => database(name)),
});

const ACCESSIBLE = {
  WHEN_UNLOCKED: 'AccessibleWhenUnlocked',
  AFTER_FIRST_UNLOCK: 'AccessibleAfterFirstUnlock',
  ALWAYS: 'AccessibleAlways',
  WHEN_PASSCODE_SET_THIS_DEVICE_ONLY: 'AccessibleWhenPasscodeSetThisDeviceOnly',
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'AccessibleWhenUnlockedThisDeviceOnly',
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 'AccessibleAfterFirstUnlockThisDeviceOnly',
  ALWAYS_THIS_DEVICE_ONLY: 'AccessibleAlwaysThisDeviceOnly',
};

type CloudOptions = { cloudSync?: boolean };
type KeychainOptions = (CloudOptions & { service?: string; accessible?: string }) | string;
type ServerOptions = (CloudOptions & { server: string }) | string;

/**
 * Whether an item is one of the iCloud Keychain. On an iPhone one saved for it (cloudSync) is
 * another item than one that stays on the phone, and every call finds only the kind it asks
 * for (kSecAttrSynchronizable, in each query of RNKeychainManager.mm). Android has no such split.
 */
const inCloud = (options?: CloudOptions | string): boolean =>
  phone().platform === 'ios' && typeof options === 'object' && options.cloudSync === true;

const serviceOf = (options?: KeychainOptions): string =>
  (typeof options === 'string' ? options : options?.service) ?? 'default';
const serviceKey = (options?: KeychainOptions): string =>
  `${inCloud(options) ? 'icloud-service:' : ''}${serviceOf(options)}`;

const serverOf = (options: ServerOptions): string =>
  typeof options === 'string' ? options : options.server;
/** Where a server's password is kept, apart from a service of the same name. */
const serverKey = (named: ServerOptions, options: CloudOptions | string = named): string =>
  `${inCloud(options) ? 'icloud' : 'server'}:${serverOf(named)}`;

const found = (where: Record<string, string>, entry: KeychainEntry | undefined) =>
  entry
    ? { ...where, storage: 'keychain', username: entry.username, password: entry.password }
    : false;

const keychainMembers = whileAlive({
  ACCESSIBLE,
  setGenericPassword: async (username: string, password: string, options?: KeychainOptions) => {
    const accessible = typeof options === 'object' ? options.accessible : undefined;
    phone().keychain.set(serviceKey(options), { username, password, accessible });
    return { service: serviceOf(options), storage: 'keychain' };
  },
  getGenericPassword: async (options?: KeychainOptions) =>
    found({ service: serviceOf(options) }, phone().keychain.get(serviceKey(options))),
  hasGenericPassword: async (options?: KeychainOptions) =>
    phone().keychain.has(serviceKey(options)),
  resetGenericPassword: async (options?: KeychainOptions) => {
    phone().keychain.delete(serviceKey(options));
    return true;
  },
  setInternetCredentials: async (
    server: string,
    username: string,
    password: string,
    options?: CloudOptions,
  ) => {
    phone().keychain.set(serverKey(server, options), { username, password });
    return { service: server, storage: 'keychain' };
  },
  // What it answers names a server on an iPhone and a service on Android, whatever the
  // library's types say (RNKeychainManager.mm, KeychainModule.kt).
  getInternetCredentials: async (server: string, options?: CloudOptions) =>
    found(
      phone().platform === 'ios' ? { server } : { service: server },
      phone().keychain.get(serverKey(server, options)),
    ),
  hasInternetCredentials: async (server: ServerOptions) => phone().keychain.has(serverKey(server)),
  resetInternetCredentials: async (server: ServerOptions) => {
    phone().keychain.delete(serverKey(server));
    return true;
  },
});

export const keychain = strict('react-native-keychain', {
  __esModule: true,
  ...keychainMembers,
  default: strict('react-native-keychain', keychainMembers),
});

// Both of the library's native modules reject a missing key with code "404".
const missingKey = () => Object.assign(new Error('key does not present'), { code: '404' });

export const secureKeyStore = strict('react-native-secure-key-store', {
  __esModule: true,
  ACCESSIBLE,
  default: strict(
    'react-native-secure-key-store',
    whileAlive({
      get: async (key: string) => {
        const value = phone().secureKeys.get(key);
        if (value === undefined) throw missingKey();
        return value;
      },
      set: async (key: string, value: string) => {
        phone().secureKeys.set(key, value);
        return 'key stored successfully';
      },
      remove: async (key: string) => {
        phone().secureKeys.delete(key);
        return 'cleared alias';
      },
      setResetOnAppUninstallTo: () => true,
    }),
  ),
});

const clipboardMembers = strict(
  'clipboard',
  whileAlive({
    getString: async () => phone().clipboard,
    setString: (text: string) => {
      phone().clipboard = text;
    },
    hasString: async () => phone().clipboard !== '',
  }),
);

export const clipboard = strict('clipboard', { __esModule: true, default: clipboardMembers });
