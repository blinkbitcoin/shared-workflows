/**
 * What an app's own code in its web build works with, `story-contract/web-app/phone`: its setup
 * module, and its stand-ins for the libraries this package has none for.
 */
export { default as files } from './fs.js';
export { addNativeModules } from './native-modules.js';
export { playServer } from './outside.js';
export { listeners, phone, store, storyPhone, strict } from './phone.js';
