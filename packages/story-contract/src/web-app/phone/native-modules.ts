// React Native's native modules, as far as there is one in a page. An app adds its own from its
// setup module (`addNativeModules`); one that is asked for and not there fails by name.
import { COMPUTER } from './outside.ts';
import { strict } from './phone.ts';
import { settings } from './settings.ts';

const scriptURL = `http://${COMPUTER}:${settings.metroPort}/index.bundle`;

export const nativeModules: Record<string, object> = {
  SourceCode: { scriptURL, getConstants: () => ({ scriptURL }) },
};

/** The app's own native modules, by the name it asks for. */
export const addNativeModules = (modules: Readonly<Record<string, object>>): void => {
  const emitter = { addListener: () => {}, removeListeners: () => {} };
  for (const [name, members] of Object.entries(modules))
    nativeModules[name] = strict(name, { ...emitter, ...members });
};

export const TurboModuleRegistry = {
  get: (name: string) => nativeModules[name] ?? null,
  getEnforcing: (name: string) => nativeModules[name] ?? strict(name, {}),
};
