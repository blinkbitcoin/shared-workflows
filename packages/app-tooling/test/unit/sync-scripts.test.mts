// lib/sync-scripts.mts: the scripts sync-tooling gives an app. Covered: one
// shared command for every script the contract requires and no other, and each
// command runs something an app has; the scripts that run a tool sync-tooling
// removes (ESLint, Prettier), each separator kept, a script left with nothing
// deleted, and a script that only names the tool in another word left alone.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { readDevDependencies } from '../../src/lib/sync-dependencies.mts';
import {
  SHARED_FIX_SCRIPTS,
  SHARED_SCRIPTS,
  scriptsRunning,
  sharedCommand,
  withoutCalls,
  withScripts,
} from '../../src/lib/sync-scripts.mts';

const contract = JSON.parse(readFileSync(new URL('../../contract.json', import.meta.url), 'utf8'));
const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
const devDependencies = readDevDependencies();

/** A contract row, as far as these cases read it. */
interface Row {
  kind: string;
  target: string;
}

test('every script the contract requires has a shared command, and nothing else does', () => {
  const required = contract.requirements.filter((r: Row) => r.kind === 'package-script').map((r: Row) => r.target);
  assert.deepEqual(Object.keys(SHARED_SCRIPTS).toSorted(), [...new Set(required)].toSorted());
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
  for (const [name, command] of Object.entries({ ...SHARED_SCRIPTS, ...SHARED_FIX_SCRIPTS })) {
    for (const part of command.split('&&').map((p) => p.trim().split(/\s+/))) {
      if (part[0] === 'node') {
        // A pinned package's program run by path: the TypeScript 7 alias, whose
        // `tsc` would collide with the SDK-tied typescript's.
        const [, owner, scoped] = /^node_modules\/((?:@[^/]+\/)?[^/]+)\/(.+)$/.exec(part[1] as string) ?? [];
        assert.ok((owner as string) in devDependencies.pins, `${name}: ${part[1]} is no pinned package's file`);
        assert.equal(scoped, 'bin/tsc', name);
      } else if (part[0] === 'bash') {
        assert.match(part[1] as string, /^node_modules\/@blinkbitcoin\/app-tooling\//, name);
        assert.ok(
          existsSync(
            new URL(`../../${part[1]?.replace('node_modules/@blinkbitcoin/app-tooling/', '')}`, import.meta.url),
          ),
          `${name}: ${part[1]}`,
        );
      } else {
        assert.ok(programs.has(part[0] as string), `${name}: ${part[0]} is nothing an app has`);
      }
    }
  }
  assert.ok(
    Object.keys(devDependencies.pins).includes('@playwright/test') &&
      Object.keys(devDependencies.pins).includes('jest'),
  );
});

test('fix:lint fixes with the two linters check:lint checks with, on the same paths and with the same flags', () => {
  const linters = (command: string) => command.split('&&').map((part) => part.trim().split(/\s+/));
  const [biomeCheck, oxlintCheck] = linters(SHARED_SCRIPTS['check:lint'] as string) as [string[], string[]];
  const [biomeFix, oxlintFix] = linters(SHARED_FIX_SCRIPTS['fix:lint'] as string) as [string[], string[]];
  assert.deepEqual(
    biomeFix,
    ['biome', 'check', '--write', '.'],
    'Biome lints, formats and orders imports, and writes its safe fixes',
  );
  assert.equal(biomeFix.at(-1), biomeCheck.at(-1), 'Biome runs over the same path');
  assert.deepEqual(oxlintFix, [oxlintCheck[0], '--fix', ...oxlintCheck.slice(1)], "oxlint is check:lint's, with --fix");
  assert.equal(
    SHARED_FIX_SCRIPTS['check:lint'],
    undefined,
    'a required script has its command in SHARED_SCRIPTS alone',
  );
});

test('the shared command of a script comes from either table, and a name in neither has none', () => {
  assert.equal(sharedCommand('check:lint'), SHARED_SCRIPTS['check:lint']);
  assert.equal(sharedCommand('fix:lint'), SHARED_FIX_SCRIPTS['fix:lint']);
  assert.equal(sharedCommand('lint:report'), undefined);
  assert.equal(sharedCommand('constructor'), undefined, 'an Object property is no script');
});

test('a command loses the commands that run a tool, and keeps the separators of the rest', () => {
  const cases = [
    ['eslint', 'eslint .', ''],
    ['eslint', 'biome lint . && eslint .', 'biome lint .'],
    ['eslint', 'eslint . --fix && tsc --noEmit', 'tsc --noEmit'],
    ['eslint', 'prettier --check .; eslint . --max-warnings=0; jest', 'prettier --check .; jest'],
    ['eslint', 'node_modules/.bin/eslint src || echo failed', 'echo failed'],
    ['eslint', 'pnpm exec eslint . && biome format .', 'biome format .'],
    ['eslint', 'a;eslint .;', 'a;'],
    ['eslint', 'biome lint . && eslint-config-check', 'biome lint . && eslint-config-check'],
    ['prettier', 'prettier --write .', ''],
    ['prettier', 'eslint . && prettier --check .', 'eslint .'],
    ['prettier', 'npx prettier --check "src/**/*.ts" && tsc', 'tsc'],
    ['prettier', 'echo prettier-plugin-x', 'echo prettier-plugin-x'],
  ];
  for (const [tool, command, want] of cases)
    assert.equal(withoutCalls(command as string, tool as string), want, `${tool}: ${command}`);
});

test('the scripts that run a tool: the shared command for the name (fix:lint too), else the rest, else deleted; others not listed', () => {
  const scripts = {
    'check:lint': 'eslint .',
    'check:format': 'prettier --check .',
    'fix:lint': 'biome check --write . && eslint . --fix',
    'fix:imports': 'biome check --write . && eslint . --fix',
    'lint:report': 'eslint . -f json',
    'lint:plugins': 'echo eslint-plugin-expo',
    start: 'expo start',
  };
  const changed = scriptsRunning(scripts, 'eslint');
  assert.deepEqual(changed, [
    { name: 'check:lint', have: 'eslint .', want: SHARED_SCRIPTS['check:lint'] },
    { name: 'fix:lint', have: 'biome check --write . && eslint . --fix', want: SHARED_FIX_SCRIPTS['fix:lint'] },
    { name: 'fix:imports', have: 'biome check --write . && eslint . --fix', want: 'biome check --write .' },
    { name: 'lint:report', have: 'eslint . -f json', want: null },
  ]);
  assert.deepEqual(scriptsRunning(scripts, 'prettier'), [
    { name: 'check:format', have: 'prettier --check .', want: SHARED_SCRIPTS['check:format'] },
  ]);
  assert.deepEqual(withScripts(scripts, changed), {
    'check:lint': SHARED_SCRIPTS['check:lint'],
    'check:format': 'prettier --check .',
    'fix:lint': SHARED_FIX_SCRIPTS['fix:lint'],
    'fix:imports': 'biome check --write .',
    'lint:plugins': 'echo eslint-plugin-expo',
    start: 'expo start',
  });
  assert.equal(scripts['lint:report'], 'eslint . -f json', 'the given scripts are left as they were');
  assert.deepEqual(scriptsRunning(undefined, 'eslint'), []);
});
