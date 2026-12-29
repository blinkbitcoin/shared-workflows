// React Native's native modules, as far as there is one in a page. An app adds its own from its
// setup module (`addNativeModules`); one that is asked for and not there fails by name.
import { COMPUTER } from './outside.js';
import { strict } from './phone.js';
import { settings } from './settings.js';
const scriptURL = `http://${COMPUTER}:${settings.metroPort}/index.bundle`;
export const nativeModules = {
    SourceCode: { scriptURL, getConstants: () => ({ scriptURL }) },
};
/** The app's own native modules, by the name it asks for. */
export const addNativeModules = (modules) => {
    const emitter = { addListener: () => { }, removeListeners: () => { } };
    for (const [name, members] of Object.entries(modules))
        nativeModules[name] = strict(name, { ...emitter, ...members });
};
export const TurboModuleRegistry = {
    get: (name) => nativeModules[name] ?? null,
    getEnforcing: (name) => nativeModules[name] ?? strict(name, {}),
};
