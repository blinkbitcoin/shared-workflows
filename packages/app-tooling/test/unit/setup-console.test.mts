import assert from 'node:assert/strict';
import { test } from 'node:test';
// The lifecycle globals first: a Jest setup file registers its hooks on them
// as it is evaluated, and module evaluation follows import order.
// oxlint-disable-next-line import/no-unassigned-import
import '../fixtures/stubs/jest-globals.mjs';
import setup from '../../expo/jest/setup-console.cjs';
import { registered } from '../fixtures/stubs/jest-globals.mjs';

test('the setup file exports nothing and installs the guard on the Jest globals', () => {
  assert.deepEqual(setup, {});
  assert.equal(registered.beforeEach.length, 1);
  assert.equal(registered.afterEach.length, 1);
});

test('the hooks it registered start the recorder and fail a noisy test', () => {
  const [start] = registered.beforeEach as [() => unknown];
  const [finish] = registered.afterEach as [() => unknown];
  start();
  console.error('slipped out');
  assert.throws(finish, /console\.error: slipped out/);
});
