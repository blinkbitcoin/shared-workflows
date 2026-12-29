// What the app's settings say about it (../../domain/web-app.mts), from the page's HTML.
import type { PageSettings } from '../../domain/web-app.mts';

const NONE: PageSettings = {
  name: '',
  version: '1.0.0',
  build: '1',
  reactNative: '0.0.0',
  metroPort: 0,
  hosts: {},
  env: {},
  remoteConfig: {},
};

export const settings: PageSettings = {
  ...NONE,
  ...(globalThis as { storyPage?: Partial<PageSettings> }).storyPage,
};
