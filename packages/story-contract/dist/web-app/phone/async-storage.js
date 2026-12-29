import { store } from './phone.js';
const s = store('app');
const storage = {
    getItem: async (k) => s.get(k),
    setItem: async (k, v) => s.set(k, v),
    removeItem: async (k) => s.delete(k),
    getMany: async (ks) => Object.fromEntries(ks.map((k) => [k, s.get(k)])),
    setMany: async (vs) => {
        for (const [k, v] of Object.entries(vs))
            s.set(k, v);
    },
    removeMany: async (ks) => ks.forEach(s.delete),
    getAllKeys: async () => s.keys(),
    clear: async () => s.keys().forEach(s.delete),
};
export default storage;
export const createAsyncStorage = () => storage;
