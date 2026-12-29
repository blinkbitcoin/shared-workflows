// The phone's stores: app storage, the keychain, the older secure key store, the clipboard.
import { phone, strict, whileAlive } from './phone';
/** The phone's side of the library takes text and nothing else, for one entry or for many. */
const write = (store, values) => {
    for (const [key, value] of Object.entries(values))
        if (typeof value !== 'string')
            throw new TypeError(`${key}: a string is needed, not ${typeof value}`);
    for (const [key, value] of Object.entries(values))
        store.set(key, value);
};
const storageOn = (entries) => strict('async-storage', whileAlive({
    getItem: async (key) => entries().get(key) ?? null,
    setItem: async (key, value) => write(entries(), { [key]: value }),
    removeItem: async (key) => void entries().delete(key),
    getMany: async (keys) => Object.fromEntries(keys.map((key) => [key, entries().get(key) ?? null])),
    setMany: async (values) => write(entries(), values),
    removeMany: async (keys) => {
        for (const key of keys)
            entries().delete(key);
    },
    getAllKeys: async () => [...entries().keys()],
    clear: async () => entries().clear(),
}));
/** A database by its name, made the first time it is opened. */
const database = (name) => {
    const { databases } = phone();
    const store = databases.get(name) ?? new Map();
    databases.set(name, store);
    return store;
};
export const asyncStorage = strict('async-storage', {
    __esModule: true,
    // The one store the library had before an app could name its databases.
    default: storageOn(() => phone().storage),
    createAsyncStorage: (name) => storageOn(() => database(name)),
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
/**
 * Whether an item is one of the iCloud Keychain. On an iPhone one saved for it (cloudSync) is
 * another item than one that stays on the phone, and every call finds only the kind it asks
 * for (kSecAttrSynchronizable, in each query of RNKeychainManager.mm). Android has no such split.
 */
const inCloud = (options) => phone().platform === 'ios' && typeof options === 'object' && options.cloudSync === true;
const serviceOf = (options) => (typeof options === 'string' ? options : options?.service) ?? 'default';
const serviceKey = (options) => `${inCloud(options) ? 'icloud-service:' : ''}${serviceOf(options)}`;
const serverOf = (options) => typeof options === 'string' ? options : options.server;
/** Where a server's password is kept, apart from a service of the same name. */
const serverKey = (named, options = named) => `${inCloud(options) ? 'icloud' : 'server'}:${serverOf(named)}`;
const found = (where, entry) => entry
    ? { ...where, storage: 'keychain', username: entry.username, password: entry.password }
    : false;
const keychainMembers = whileAlive({
    ACCESSIBLE,
    setGenericPassword: async (username, password, options) => {
        const accessible = typeof options === 'object' ? options.accessible : undefined;
        phone().keychain.set(serviceKey(options), { username, password, accessible });
        return { service: serviceOf(options), storage: 'keychain' };
    },
    getGenericPassword: async (options) => found({ service: serviceOf(options) }, phone().keychain.get(serviceKey(options))),
    hasGenericPassword: async (options) => phone().keychain.has(serviceKey(options)),
    resetGenericPassword: async (options) => {
        phone().keychain.delete(serviceKey(options));
        return true;
    },
    setInternetCredentials: async (server, username, password, options) => {
        phone().keychain.set(serverKey(server, options), { username, password });
        return { service: server, storage: 'keychain' };
    },
    // What it answers names a server on an iPhone and a service on Android, whatever the
    // library's types say (RNKeychainManager.mm, KeychainModule.kt).
    getInternetCredentials: async (server, options) => found(phone().platform === 'ios' ? { server } : { service: server }, phone().keychain.get(serverKey(server, options))),
    hasInternetCredentials: async (server) => phone().keychain.has(serverKey(server)),
    resetInternetCredentials: async (server) => {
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
    default: strict('react-native-secure-key-store', whileAlive({
        get: async (key) => {
            const value = phone().secureKeys.get(key);
            if (value === undefined)
                throw missingKey();
            return value;
        },
        set: async (key, value) => {
            phone().secureKeys.set(key, value);
            return 'key stored successfully';
        },
        remove: async (key) => {
            phone().secureKeys.delete(key);
            return 'cleared alias';
        },
        setResetOnAppUninstallTo: () => true,
    })),
});
const clipboardMembers = strict('clipboard', whileAlive({
    getString: async () => phone().clipboard,
    setString: (text) => {
        phone().clipboard = text;
    },
    hasString: async () => phone().clipboard !== '',
}));
export const clipboard = strict('clipboard', { __esModule: true, default: clipboardMembers });
