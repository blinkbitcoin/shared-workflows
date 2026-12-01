// lib/sync-scripts.mjs: the scripts sync-tooling gives an app. Covered: one
// shared command for every script the contract requires and no other, and each
// command runs something an app has.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { readDevDependencies } from './lib/sync-dependencies.mjs';
import { SHARED_SCRIPTS } from './lib/sync-scripts.mjs';

const contract = JSON.parse(readFileSync(new URL('./contract.json', import.meta.url), 'utf8'));
const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));
const devDependencies = readDevDependencies();

test('every script the contract requires has a shared command, and nothing else does', () => {
  const required = contract.requirements.filter((r) => r.kind === 'package-script').map((r) => r.target);
  assert.deepEqual(Object.keys(SHARED_SCRIPTS).sort(), [...new Set(required)].sort());
});

test('every shared command runs something an app has: a program of this package, a pinned package, a mise tool or make', () => {
  const programs = new Set([
    ...Object.keys(pkg.bin),
    // The programs of the pinned packages.
    'biome',
    'oxlint',
    'knip',
    'jest',
    'playwright',
    // .mise.toml tools, and what every machine has.
    'typos',
    'pnpm',
    'make',
  ]);
  for (const [name, command] of Object.entries(SHARED_SCRIPTS)) {
    for (const part of command.split('&&').map((p) => p.trim().split(/\s+/))) {
      if (part[0] === 'node') {
        // A pinned package's program run by path: the TypeScript 7 alias, whose
        // `tsc` would collide with the SDK-tied typescript's.
        const [, owner, scoped] = /^node_modules\/((?:@[^/]+\/)?[^/]+)\/(.+)$/.exec(part[1]) ?? [];
        assert.ok(owner in devDependencies.pins, `${name}: ${part[1]} is no pinned package's file`);
        assert.equal(scoped, 'bin/tsc', name);
      } else if (part[0] === 'bash') {
        assert.match(part[1], /^node_modules\/@blinkbitcoin\/app-tooling\//, name);
        assert.ok(existsSync(new URL(`./${part[1].replace('node_modules/@blinkbitcoin/app-tooling/', '')}`, import.meta.url)), `${name}: ${part[1]}`);
      } else {
        assert.ok(programs.has(part[0]), `${name}: ${part[0]} is nothing an app has`);
      }
    }
  }
  assert.ok(Object.keys(devDependencies.pins).includes('@playwright/test') && Object.keys(devDependencies.pins).includes('jest'));
});
