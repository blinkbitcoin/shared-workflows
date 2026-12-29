// @react-native-async-storage/async-storage, as version 3 has it.
import { store } from './phone.ts';

const database = (s: ReturnType<typeof store>) => ({
  getItem: async (k: string) => s.get(k),
  setItem: async (k: string, v: string) => s.set(k, v),
  removeItem: async (k: string) => s.delete(k),
  getMany: async (ks: string[]) => Object.fromEntries(ks.map((k) => [k, s.get(k)])),
  setMany: async (vs: Record<string, string>) => {
    for (const [k, v] of Object.entries(vs)) s.set(k, v);
  },
  removeMany: async (ks: string[]) => ks.forEach(s.delete),
  getAllKeys: async () => s.keys(),
  clear: async () => s.keys().forEach(s.delete),
});
/** The one every app has, and those it names itself, each apart from the others. */
export default database(store('app'));
export const createAsyncStorage = (name: string) =>
  database(store(`database ${encodeURIComponent(name)}`));
