import assert from 'node:assert/strict';
import { it } from 'node:test';
import { fontFiles, pageHtml } from '../../../src/runtime/web-app-html.mts';

const FONTS = {
  families: { 'Lato-Regular': 'Lato.ttf', Icons: 'Icons.ttf' },
  text: ['Lato-Regular'],
};
const SETTINGS = {
  name: 'TheApp',
  version: '1.0.0',
  build: '1',
  reactNative: '0.88.2',
  metroPort: 8082,
  hosts: { 'https://api.example': '' },
  env: { NOTE: '</script><script>alert(1)</script>' },
  remoteConfig: {},
};
const html = pageHtml(SETTINGS, FONTS);

it('starts the app in a root of the page’s own', () => {
  assert.match(html, /<div id="root"><\/div>/);
  assert.match(html, /<script src="\/app\.js"><\/script>/);
});

it('tells the page what the app’s settings are, whatever is in them', () => {
  const [, told = ''] = /globalThis\.storyPage = (.*?);\n/.exec(html) ?? [];
  assert.deepEqual(JSON.parse(told), SETTINGS);
  assert.equal(html.split('<script>').length, 2);
});

it('names every font once by its family, and Android’s emoji inside the text fonts', () => {
  assert.deepEqual(fontFiles(FONTS), [
    'Lato.ttf',
    'Icons.ttf',
    'Roboto-Regular.ttf',
    'NotoColorEmoji.ttf',
    'NotoColorEmojiFlags.ttf',
  ]);
  for (const font of fontFiles(FONTS)) assert.ok(html.includes(`/fonts/${font}`), font);
  for (const [family, faces] of [
    ['Lato-Regular', 3],
    ['Roboto', 3],
    ['Icons', 1],
  ] as const) {
    const found = html.match(new RegExp(`@font-face\\{font-family:"${family}"[^}]*\\}`, 'g')) ?? [];
    assert.equal(found.length, faces, family);
    assert.equal(found.filter((face) => face.includes('unicode-range')).length, faces - 1);
  }
});
