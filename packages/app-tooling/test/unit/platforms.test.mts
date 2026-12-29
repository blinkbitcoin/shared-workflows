// lib/platforms.mts: the platform versions and the comparison every reader of
// them uses. Covered: the table is versions.json's, the consumer guide shows
// every version at its value, and dotted versions compare part by part as
// numbers.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { PLATFORMS, versionAtLeast } from '../../src/lib/platforms.mts';

const TABLE = JSON.parse(readFileSync(new URL('../../versions.json', import.meta.url), 'utf8'));

test('the platform versions are versions.json platforms, shipped in the package', () => {
  assert.deepEqual(PLATFORMS, TABLE.platforms);
});

test("the consumer guide's Platform versions table shows every version at its value", () => {
  const guide = readFileSync(new URL('../../../../docs/consumer-guide.md', import.meta.url), 'utf8');
  const section = guide.slice(guide.indexOf('\n## Platform versions\n'), guide.indexOf('\n## Expo or bare\n'));
  const ticked = (cell: string) => [...cell.matchAll(/`([^`]+)`/g)].map(([, text]) => text as string);
  const shown: string[] = [];
  for (const [, keyCell, valueCell] of section.matchAll(/^\| (`[a-z]+\.[^|]+) \| ([^|]+) \|/gm)) {
    const keys = ticked(keyCell as string);
    const values = ticked(valueCell as string);
    // One value for several keys says they are all that value.
    keys.forEach((key, i) => {
      assert.equal(
        values.length === 1 ? values[0] : values[i],
        key.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown>)[part], TABLE.platforms),
        key,
      );
    });
    shown.push(...keys);
  }
  const every = ['ios', 'android'].flatMap((os) => Object.keys(TABLE.platforms[os]).map((key) => `${os}.${key}`));
  assert.deepEqual(shown.toSorted(), every.toSorted(), 'every version has a row');
});

test('versionAtLeast compares dotted versions part by part, as numbers', () => {
  assert.equal(versionAtLeast('27.10', '27.2'), true);
  assert.equal(versionAtLeast('27.0', '27'), true);
  assert.equal(versionAtLeast('27', '27.0'), true);
  assert.equal(versionAtLeast(37, '37'), true);
  assert.equal(versionAtLeast('26.9', '27'), false);
  assert.equal(versionAtLeast('37.0.0', '37.0.1'), false);
});
