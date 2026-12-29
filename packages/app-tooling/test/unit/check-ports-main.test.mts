import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { main as program } from '../../src/bin/check-ports.mts';
import * as entry from '../../src/lib/check-ports-main.mts';

test("it exports the program's entry and none of its helpers", () => {
  assert.deepEqual(Object.keys(entry), ['main']);
  assert.equal(entry.main, program);
});

test('the package exports it as check-ports, and still runs the program itself as the check-ports bin', () => {
  const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
  assert.equal(pkg.exports['./check-ports'], './dist/lib/check-ports-main.mjs');
  assert.equal(pkg.bin['check-ports'], './dist/bin/check-ports.mjs');
});
