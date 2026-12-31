import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { jestOrphans, parseJestConfig } from '../../../src/domain/jest-config.mts';

const PATHS = { stories: 'jest/stories', story: 'jest/story.ts' };
const refused = (more: Record<string, unknown>, message: RegExp) =>
  assert.throws(() => parseJestConfig({ ...PATHS, ...more }), message);

describe('parseJestConfig', () => {
  it('is none when the contract has no such section', () => {
    assert.equal(parseJestConfig(undefined), null);
  });

  it('needs only where the tests go and the module that exports story', () => {
    assert.deepEqual(parseJestConfig(PATHS), {
      ...PATHS,
      config: null,
      command: ['pnpm', 'exec', 'jest'],
      ignore: [],
      texts: [],
      lists: {
        exclusive: [],
        releaseBuild: [],
        hardware: {},
        iphone: { words: [], labels: {}, swipesBack: {}, tapsBack: {}, androidOnly: {} },
      },
    });
    assert.throws(() => parseJestConfig({ stories: 'x' }), /story/);
    assert.throws(() => parseJestConfig('jest'), /contract\.jest/);
  });

  it('takes every list as it is written', () => {
    const iphone = {
      words: [{ android: 'Google Drive', iphone: 'Apple iCloud' }],
      labels: { 'a-1': { why: 'one element', words: { Dollar: 'Dollar, off' } } },
      swipesBack: { 'a-2': 'the swipe is blocked' },
      tapsBack: { 'a-3': { why: 'a button only', button: 'Cancel' } },
      androidOnly: { 'a-4': 'the back key' },
    };
    const lists = {
      exclusive: [{ fixture: 'account', param: 'username', unless: { kind: 'local' } }],
      releaseBuild: ['backend:bundled-js'],
      hardware: { 'a-5': { camera: 'an invoice' } },
    };
    assert.deepEqual(parseJestConfig({ ...PATHS, ...lists, iphone })?.lists, { ...lists, iphone });
    const [claim] =
      parseJestConfig({ ...PATHS, exclusive: [{ fixture: 'a', param: 'b' }] })?.lists.exclusive ??
      [];
    assert.deepEqual(claim, { fixture: 'a', param: 'b', unless: {} });
  });

  it('takes the configuration and the command `run --jest` runs with', () => {
    const run = { config: 'jest.config.js', command: ['npx', 'jest'] };
    const { config, command } = parseJestConfig({ ...PATHS, ...run }) ?? {};
    assert.deepEqual({ config, command }, run);
    refused({ command: [] }, /contract\.jest\.command must name a command/);
    refused({ command: 'jest' }, /contract\.jest\.command must be a list/);
  });

  it('names the entry that is not what it should be', () => {
    refused({ releaseBuild: 'x' }, /contract\.jest\.releaseBuild must be a list/);
    refused({ releaseBuild: [1] }, /contract\.jest\.releaseBuild\[0\] must be a non-empty string/);
    refused({ exclusive: [{ fixture: 'a' }] }, /contract\.jest\.exclusive\[0\]\.param must be/);
    refused({ hardware: { 'a-1': { nfc: '' } } }, /contract\.jest\.hardware\.a-1\.nfc must be/);
    refused({ iphone: { labels: { x: {} } } }, /contract\.jest\.iphone\.labels\.x\.why must be/);
  });
});

describe('jestOrphans', () => {
  const jest = parseJestConfig({
    ...PATHS,
    hardware: { 'a-1': { nfc: 'a card' }, 'gone-1': { nfc: 'a card' } },
    iphone: {
      labels: { 'a-1': { why: 'one' }, 'gone-2': { why: 'one' } },
      swipesBack: { 'gone-3': 'why' },
      tapsBack: { 'gone-4': { why: 'why', button: 'Close' } },
      androidOnly: { 'gone-5': 'why', 'a-1': 'why' },
    },
  });

  it('names each entry of a list by story whose story is gone, and the list', () => {
    assert.deepEqual(jestOrphans(jest, new Set(['a-1'])), [
      { entry: "contract.jest.hardware's gone-1" },
      { entry: "contract.jest.iphone.labels's gone-2" },
      { entry: "contract.jest.iphone.swipesBack's gone-3" },
      { entry: "contract.jest.iphone.tapsBack's gone-4" },
      { entry: "contract.jest.iphone.androidOnly's gone-5" },
    ]);
  });

  it('has none without the section', () => {
    assert.deepEqual(jestOrphans(null, new Set()), []);
  });
});
