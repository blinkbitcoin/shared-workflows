/**
 * What an app's own code in its web build works with, `story-contract/web-app/phone`: its setup
 * module, and its stand-ins for the libraries this package has none for.
 */
export { default as files } from './fs.ts';
export { addNativeModules } from './native-modules.ts';
export { type Played, playServer } from './outside.ts';
export { listeners, type Position, phone, store, storyPhone, strict } from './phone.ts';
