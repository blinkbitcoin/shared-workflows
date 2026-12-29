// @react-native-async-storage/async-storage, as version 3 has it.
import { store } from './phone.js';
const database = (s) => ({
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
});
/** The one every app has, and those it names itself, each apart from the others. */
export default database(store('app'));
export const createAsyncStorage = (name) => database(store(`database ${encodeURIComponent(name)}`));
