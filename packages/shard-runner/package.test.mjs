import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const pkg = JSON.parse(read('./package.json'));

test('every export in @blinkbitcoin/shard-runner exists and is published', () => {
  const targets = Object.values(pkg.exports).flatMap((t) =>
    typeof t === 'string' ? [t] : Object.values(t),
  );
  for (const target of targets) {
    assert.ok(existsSync(new URL(target, import.meta.url)), target);
    const published =
      target === './package.json' ||
      pkg.files.some((entry) => target === `./${entry}` || target.startsWith(`./${entry}/`));
    assert.ok(published, `${target} missing from files`);
  }
});

test('ships README, CHANGELOG, and the repository LICENSE', () => {
  for (const file of ['README.md', 'CHANGELOG.md', 'LICENSE']) {
    assert.ok(pkg.files.includes(file), file);
    assert.ok(existsSync(new URL(`./${file}`, import.meta.url)), file);
  }
  assert.equal(read('./LICENSE'), read('../../LICENSE'));
});
