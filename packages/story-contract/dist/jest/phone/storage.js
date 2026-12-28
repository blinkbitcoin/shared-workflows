// The phone's stores: app storage, the keychain, the older secure key store, the clipboard.
import { phone, strict, whileAlive } from './phone';
const entries = () => phone().storage;
const appStorage = strict('async-storage', whileAlive({
    getItem: async (key) => entries().get(key) ?? null,
    setItem: async (key, value) => void entries().set(key, value),
    removeItem: async (key) => void entries().delete(key),
    getMany: async (keys) => Object.fromEntries(keys.map((key) => [key, entries().get(key) ?? null])),
    setMany: async (values) => {
        for (const [key, value] of Object.entries(values))
            entries().set(key, value);
    },
    removeMany: async (keys) => {
        for (const key of keys)
            entries().delete(key);
    },
    getAllKeys: async () => [...entries().keys()],
    clear: async () => entries().clear(),
}));
export const asyncStorage = {
    __esModule: true,
    default: appStorage,
    createAsyncStorage: () => appStorage,
};
const ACCESSIBLE = {
    WHEN_UNLOCKED: 'AccessibleWhenUnlocked',
    AFTER_FIRST_UNLOCK: 'AccessibleAfterFirstUnlock',
    ALWAYS: 'AccessibleAlways',
    WHEN_PASSCODE_SET_THIS_DEVICE_ONLY: 'AccessibleWhenPasscodeSetThisDeviceOnly',
    WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'AccessibleWhenUnlockedThisDeviceOnly',
    AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 'AccessibleAfterFirstUnlockThisDeviceOnly',
    ALWAYS_THIS_DEVICE_ONLY: 'AccessibleAlwaysThisDeviceOnly',
};
const serviceOf = (options) => (typeof options === 'string' ? options : options?.service) ?? 'default';
const found = (service, entry) => entry
    ? { service, storage: 'keychain', username: entry.username, password: entry.password }
    : false;
/**
 * Where a server's password is kept. On an iPhone one saved for the iCloud Keychain
 * (cloudSync) is another item than one that stays on the phone, and a read finds only the
 * kind it asks for: the app's own code says so and asks accordingly (use-credential-backup.ts),
 * unproven here against a device. Android has no such split.
 */
const serverKey = (server, options) => phone().platform === 'ios' && options?.cloudSync ? `icloud:${server}` : `server:${server}`;
const keychainMembers = whileAlive({
    ACCESSIBLE,
    setGenericPassword: async (username, password, options) => {
        const service = serviceOf(options);
        const accessible = typeof options === 'object' ? options?.accessible : undefined;
        phone().keychain.set(service, { username, password, accessible });
        return { service, storage: 'keychain' };
    },
    getGenericPassword: async (options) => found(serviceOf(options), phone().keychain.get(serviceOf(options))),
    hasGenericPassword: async (options) => phone().keychain.has(serviceOf(options)),
    resetGenericPassword: async (options) => {
        phone().keychain.delete(serviceOf(options));
        return true;
    },
    setInternetCredentials: async (server, username, password, options) => {
        phone().keychain.set(serverKey(server, options), { username, password });
        return { service: server, storage: 'keychain' };
    },
    getInternetCredentials: async (server, options) => found(server, phone().keychain.get(serverKey(server, options))),
    hasInternetCredentials: async (server) => phone().keychain.has(`server:${server}`),
    resetInternetCredentials: async (server) => {
        phone().keychain.delete(`server:${typeof server === 'string' ? server : server.server}`);
    },
});
export const keychain = strict('react-native-keychain', {
    __esModule: true,
    ...keychainMembers,
    default: keychainMembers,
});
// Both native modules reject a missing key with code "404" (see __mocks__/react-native-secure-key-store.ts).
const missingKey = () => Object.assign(new Error('key does not present'), { code: '404' });
export const secureKeyStore = {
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
};
const clipboardMembers = strict('clipboard', whileAlive({
    getString: async () => phone().clipboard,
    setString: (text) => {
        phone().clipboard = text;
    },
    hasString: async () => phone().clipboard !== '',
}));
export const clipboard = { __esModule: true, default: clipboardMembers };
