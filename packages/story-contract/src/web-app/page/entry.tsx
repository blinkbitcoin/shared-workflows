// Starts the real app in the page: the page's own rules and Node's globals first, then what the
// app's setup module does, then the app's index.
// biome-ignore-all lint/suspicious/noConsole: the console is where a run in a browser reports
/* oxlint-disable no-console */
import './touch.ts';
import './rules.ts';
import '../phone/globals.ts';
import '../phone/outside.ts';
import { AppRegistry, StyleSheet } from 'react-native-web';
import { settings } from '../phone/settings.ts';

// One device pixel, as on Android, before the app makes its styles; the browser's version says 1.
StyleSheet.hairlineWidth = 1 / devicePixelRatio;

// Asked for in this order, which `import` would not keep.
const start = async () => {
  const setup = require('story-contract:setup') as { default?: () => unknown };
  await setup.default?.();
  require('story-contract:app');
  AppRegistry.runApplication(settings.name, { rootTag: document.getElementById('root') });
};
/** For a test to wait on; a page has nobody waiting. */
export const started = start().catch((error) => console.error('[web] start failed', error));
