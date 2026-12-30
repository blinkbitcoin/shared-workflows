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

it('finds the written parts of a pattern, but for what is too short to tell', () => {
  assert.deepEqual(pattern('You sent .* to \\w+'), ['You sent']);
  assert.deepEqual(pattern('\\$[0-9,.]+ received(?: today)?'), ['received', ': today']);
  assert.deepEqual(pattern('Sure\\? Send \\d{2,3} now'), ['Sure', 'Send', 'now']);
  assert.deepEqual(pattern('.*\\d+'), []);
});
