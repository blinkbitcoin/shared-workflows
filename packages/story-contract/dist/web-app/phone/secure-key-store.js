import { store } from './phone.js';
export { ACCESSIBLE } from './keychain.js';
const s = store('secure');
export default {
    get: async (k) => {
        const v = s.get(k);
        if (v === null)
            throw Object.assign(new Error('key does not present'), { code: '404' });
        return v;
    },
    set: async (k, v) => {
        s.set(k, v);
        return 'key stored successfully';
    },
    remove: async (k) => {
        s.delete(k);
        return 'cleared alias';
    },
    setResetOnAppUninstallTo: () => true,
};
