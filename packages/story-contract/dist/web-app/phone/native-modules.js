// React Native's native modules, as far as there is one in a page. An app adds its own from its
// setup module (`addNativeModules`), or says that the phone has none (null); one that is asked for
// and that nobody spoke of fails by name.
import { COMPUTER } from './outside.js';
import { strict } from './phone.js';
import { settings } from './settings.js';
const scriptURL = `http://${COMPUTER}:${settings.metroPort}/index.bundle`;
export const nativeModules = {
    SourceCode: { scriptURL, getConstants: () => ({ scriptURL }) },
};
/** The app's own native modules, by the name it asks for; null for one an Android phone lacks. */
export const addNativeModules = (modules) => {
    const emitter = { addListener: () => { }, removeListeners: () => { } };
    for (const [name, members] of Object.entries(modules))
        nativeModules[name] = members && strict(name, { ...emitter, ...members });
};
/** `NativeModules`, as the app and its libraries read it. */
export const NativeModules = strict('NativeModules', nativeModules);
export const TurboModuleRegistry = {
    get: (name) => nativeModules[name] ?? null,
    getEnforcing: (name) => nativeModules[name] ?? strict(name, {}),
};
