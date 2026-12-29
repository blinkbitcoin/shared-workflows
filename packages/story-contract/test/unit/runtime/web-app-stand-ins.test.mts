import assert from 'node:assert/strict';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  isReactNativesOwn,
  LIBRARIES,
  PAGE,
  pageFile,
  standInsFor,
} from '../../../src/runtime/web-app-stand-ins.mts';

const root = '/repo';
const APP = `${root}/app/screens/home.tsx`;
const LIBRARY = `${root}/node_modules/react-native-svg/lib/index.js`;
const NAVIGATION = `${root}/node_modules/@react-navigation/native/lib/module/index.js`;
const WALLET = `${root}/web/wallet.ts`;

const standInFor = standInsFor({
  rootDir: root,
  index: `${root}/index.tsx`,
  setup: `${root}/web/setup.ts`,
  standIns: { 'the-wallet': WALLET, 'react-native-fs': `${root}/web/fs.ts` },
  toldAndroid: ['@kit/base'],
});
/** The stand-in by its path in the page's code, in the app, or by its name; null for none. */
const given = (name: string, from = APP) => {
  const file = standInFor(name, from);
  if (file === null) return null;
  if (file.startsWith(PAGE)) return path.relative(PAGE, file);
  return file.startsWith(root) ? path.relative(root, file) : path.basename(file);
};

describe('what stands in for a module', () => {
  const cases: [name: string, from: string, file: string | null][] = [
    // Only the app and its UI kit are told that this is Android.
    ['react-native', APP, 'page/react-native.app.ts'],
    ['react-native', `${root}/node_modules/@kit/base/index.js`, 'page/react-native.app.ts'],
    ['react-native', `${root}/node_modules/react-native-modal/a.js`, 'page/react-native.app.ts'],
    ['react-native', LIBRARY, 'page/react-native.ts'],
    ['react-native-keychain', APP, 'phone/keychain.ts'],
    ['react-native-maps', APP, 'drawn/map.tsx'],
    ['fs', LIBRARY, 'web-nothing.cjs'],
    ['@react-native-firebase/crashlytics', APP, 'web-reports.cjs'],
    ['react', APP, null],
    ['./button', APP, null],
    // The app's own, in place of this package's when both have one.
    ['the-wallet', APP, 'web/wallet.ts'],
    ['react-native-fs', APP, 'web/fs.ts'],
    ['story-contract:app', pageFile('page/entry.tsx'), 'index.tsx'],
    ['story-contract:setup', pageFile('page/entry.tsx'), 'web/setup.ts'],
    // React Native's own files, asked for by path.
    [
      'react-native/Libraries/Utilities/codegenNativeComponent',
      LIBRARY,
      'phone/native-component.tsx',
    ],
    ['react-native/Libraries/Image/AssetRegistry', LIBRARY, null],
    ['react-native/Libraries/Core/InitializeCore', LIBRARY, null],
    ['story-contract:strict', pageFile('phone/fs.ts'), 'page/strict.ts'],
    ['react-native/package.json', LIBRARY, null],
    // The stack of screens, its header and its links.
    ['../views/NativeStackView.js', LIBRARY, 'drawn/native-stack.tsx'],
    ['./views/NativeStackView', LIBRARY, 'drawn/native-stack.tsx'],
    ['./Header/getDefaultHeaderHeight.js', LIBRARY, 'drawn/header-height.ts'],
    ['./createReactDOMStyle.js', LIBRARY, 'drawn/style.ts'],
    ['./useLinking', APP, null],
  ];
  for (const [name, from, file] of cases)
    it(`${name} in ${path.basename(from)}: ${file ?? 'nothing'}`, () => {
      assert.equal(given(name, from), file);
    });

  it('gives a stand-in the library it stands in for', () => {
    const carousel = 'react-native-reanimated-carousel';
    assert.equal(given(carousel), 'drawn/carousel.tsx');
    assert.equal(
      standInFor(carousel, pageFile('drawn/carousel.tsx')),
      `${root}/node_modules/${carousel}/src/index.tsx`,
    );
    assert.equal(standInFor('react-native-keychain', pageFile('phone/keychain.ts')), null);
    assert.equal(standInFor('the-wallet', WALLET), null);
  });

  it('gives React Navigation its phone hooks, not its browser ones', () => {
    const hook = path.join(path.dirname(NAVIGATION), 'useBackButton.native.js');
    assert.equal(standInFor('./useBackButton.js', NAVIGATION), hook);
    assert.equal(standInFor('./useBackButton', NAVIGATION), hook);
    assert.equal(standInFor('./useOnRouteFocus.js', NAVIGATION), null);
  });

  it('runs nothing before the app when the app has no setup', () => {
    const bare = standInsFor({ rootDir: root, index: APP, standIns: {}, toldAndroid: [] });
    assert.match(bare('story-contract:setup', APP) ?? '', /web-nothing\.cjs$/);
  });
});

it('knows a file of React Native’s own from what has a stand-in', () => {
  const own = ['Libraries/Utilities/Platform', 'Libraries/Core/InitializeCore', 'setup-env'];
  for (const name of own) assert.equal(isReactNativesOwn(`react-native/${name}`), true, name);
  for (const name of [
    'react-native',
    'react-native-svg/lib',
    'react-native/package.json',
    'react-native/asset-registry',
  ])
    assert.equal(isReactNativesOwn(name), false, name);
});

it('has the library each stand-in is for, by its file', () => {
  assert.equal(LIBRARIES.get(pageFile('phone/fs.ts')), 'react-native-fs');
  assert.equal(LIBRARIES.get(pageFile('drawn/map.tsx')), 'react-native-maps');
  assert.equal(LIBRARIES.get(pageFile('phone/phone.ts')), undefined);
});

it('finds the page’s files as they are in a release', () => {
  assert.equal(pageFile('drawn/map.tsx', true), path.join(PAGE, 'drawn/map.js'));
  assert.equal(pageFile('drawn/map.tsx', false), path.join(PAGE, 'drawn/map.tsx'));
});
