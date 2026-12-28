import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseJestConfig } from '../../../src/domain/jest-config.mts';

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

  it('names the entry that is not what it should be', () => {
    refused({ releaseBuild: 'x' }, /contract\.jest\.releaseBuild must be a list/);
    refused({ releaseBuild: [1] }, /contract\.jest\.releaseBuild\[0\] must be a non-empty string/);
    refused({ exclusive: [{ fixture: 'a' }] }, /contract\.jest\.exclusive\[0\]\.param must be/);
    refused({ hardware: { 'a-1': { nfc: '' } } }, /contract\.jest\.hardware\.a-1\.nfc must be/);
    refused({ iphone: { labels: { x: {} } } }, /contract\.jest\.iphone\.labels\.x\.why must be/);
  });
});
