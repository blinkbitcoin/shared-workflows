import assert from 'node:assert/strict';
import { it } from 'node:test';
import { textsOfTest } from '../../../src/domain/story-texts.mts';

it('finds every text a story test names, on either phone, once', () => {
  const test = `
  await app.runFixture("account", {"kind":"text"});
  await app.tap({ text: "Google \\"Drive\\"", iphone: "Apple iCloud" });
  await app.back({ iphone: { tap: "Close" } });
  await app.expectVisible({ text: "Close" });`;
  assert.deepEqual(textsOfTest(test), ['Google "Drive"', 'Apple iCloud', 'Close']);
});

const pattern = (value: string) => textsOfTest(`{ pattern: ${JSON.stringify(value)} }`);

it('finds the written words of a pattern, however short', () => {
  assert.deepEqual(pattern('You sent .* to \\w+'), ['You sent', 'to']);
  assert.deepEqual(pattern('.*OK.*'), ['OK']);
  assert.deepEqual(pattern('\\$[0-9,.]+ received(?: today)?'), ['received', ': today']);
  assert.deepEqual(pattern('Sure\\? Send \\d{2,3} now'), ['Sure', 'Send', 'now']);
});

it('gives a pattern without a word the text that any other holds, when it may stand for one', () => {
  for (const any of ['.*\\d+', '\\w+', '[^0-9]+']) assert.deepEqual(pattern(any), [''], any);
  for (const number of ['\\d+', '\\$[0-9,.]+', '1\\.5'])
    assert.deepEqual(pattern(number), [], number);
});
