/* The start of the app in the page: its rules, its mockSetup, its index, in that mockOrder. */
import { AppRegistry, StyleSheet } from 'react-native-web';
import { page } from '../page.ts';

const mockOrder: string[] = [];
let mockSetup: { default?: () => unknown };
jest.mock('story-contract:setup', () => mockSetup, { virtual: true });
jest.mock('story-contract:app', () => void mockOrder.push('app'), { virtual: true });

const start = async () => {
  mockOrder.length = 0;
  page({ name: 'TheApp' });
  const run = jest.fn((name: string) => mockOrder.push(name));
  await jest.isolateModulesAsync(async () => {
    jest.doMock('react-native-web', () => ({
      AppRegistry: { ...AppRegistry, runApplication: run },
      StyleSheet,
    }));
    const { started } = require('../../../src/web-app/page/entry.tsx');
    await started;
  });
  return run;
};

it('waits for the app’s mockSetup, then loads its index and runs it in the page', async () => {
  document.body.innerHTML = '<div id="root"></div>';
  mockSetup = { default: async () => void mockOrder.push('setup') };
  const run = await start();
  expect(mockOrder).toEqual(['setup', 'app', 'TheApp']);
  expect(run).toHaveBeenCalledWith('TheApp', { rootTag: document.getElementById('root') });
  expect(StyleSheet.hairlineWidth).toBe(1 / devicePixelRatio);
});

it('does without a setup', async () => {
  mockSetup = {};
  await start();
  expect(mockOrder).toEqual(['app', 'TheApp']);
});

it('says in the console why the app did not start', async () => {
  const said = jest.spyOn(console, 'error').mockImplementation(() => {});
  const broken = new Error('no key');
  mockSetup = {
    default: () => {
      throw broken;
    },
  };
  await start();
  expect(mockOrder).toEqual([]);
  expect(said).toHaveBeenCalledWith('[web] start failed', broken);
  said.mockRestore();
});
