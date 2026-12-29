// lib/sync-prettier.mts: what sync-tooling removes of Prettier from an app.
// Covered: which packages are Prettier's only, scoped plugins and shareable
// configurations included, and the ESLint ones that name Prettier left to
// lib/sync-eslint.mts; every configuration name Prettier reads, with
// .prettierignore; the prettier key in package.json found and dropped;
// packages in either field; prettier dropped when nothing imports it and kept
// while another file does; and the scripts that run prettier, an ESLint one
// left to lib/sync-eslint.mts. The shared parts are lib/sync-removal.mts's and
// lib/sync-scripts.mts's, each covered by its own test.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { defaultIo } from '../../src/bin/check-contract.mts';
import { isEslintOnly } from '../../src/lib/sync-eslint.mts';
import {
  isPrettierOnly,
  PRETTIER_CONFIGURATIONS,
  PRETTIER_IGNORE_FILES,
  prettierPlan,
  withoutPrettier,
} from '../../src/lib/sync-prettier.mts';
import { SHARED_SCRIPTS } from '../../src/lib/sync-scripts.mts';

const scratch = mkdtempSync(path.join(tmpdir(), 'sync-prettier-'));
after(() => rmSync(scratch, { recursive: true, force: true }));
let count = 0;
/** An app directory holding `files` (relative path to text). */
function app(files: Record<string, string> = {}) {
  const root = path.join(scratch, String(count++));
  mkdirSync(root, { recursive: true });
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  }
  return root;
}

test('the packages only Prettier uses, scoped plugins and configurations included', () => {
  for (const name of [
    'prettier',
    'prettier-plugin-tailwindcss',
    'prettier-config-standard',
    '@prettier/plugin-xml',
    '@trivago/prettier-plugin-sort-imports',
    '@ianvs/prettier-plugin-sort-imports',
    '@scope/prettier-config',
    '@scope/prettier-config-app',
  ]) {
    assert.equal(isPrettierOnly(name), true, name);
  }
  for (const name of [
    '@biomejs/biome',
    'pretty-format',
    'prettier-ish',
    '@scope/prettier',
    '@scope/prettier-configurator',
    '@scope/prettierrc',
    'react',
  ]) {
    assert.equal(isPrettierOnly(name), false, name);
  }
});

test("the ESLint packages that name Prettier are ESLint's to drop, not dropped twice", () => {
  for (const name of ['eslint-config-prettier', 'eslint-plugin-prettier']) {
    assert.equal(isEslintOnly(name), true, name);
    assert.equal(isPrettierOnly(name), false, name);
  }
});

test('every configuration name Prettier reads is found and removed, with .prettierignore and the prettier key', () => {
  // Prettier's own list (prettier.io/docs/configuration): .prettierrc and its
  // JSON, YAML, JSON5, JavaScript, TypeScript and TOML forms, and prettier.config.*.
  assert.deepEqual(
    [...PRETTIER_CONFIGURATIONS].toSorted(),
    [
      '.prettierrc',
      '.prettierrc.json',
      '.prettierrc.yml',
      '.prettierrc.yaml',
      '.prettierrc.json5',
      '.prettierrc.js',
      '.prettierrc.ts',
      '.prettierrc.mjs',
      '.prettierrc.mts',
      '.prettierrc.cjs',
      '.prettierrc.cts',
      '.prettierrc.toml',
      'prettier.config.js',
      'prettier.config.ts',
      'prettier.config.mjs',
      'prettier.config.mts',
      'prettier.config.cjs',
      'prettier.config.cts',
    ].toSorted(),
  );
  assert.deepEqual(PRETTIER_IGNORE_FILES, ['.prettierignore']);
  const root = app(
    Object.fromEntries([...PRETTIER_CONFIGURATIONS, ...PRETTIER_IGNORE_FILES].map((name) => [name, ''])),
  );
  const plan = prettierPlan({ name: 'app', prettier: '@scope/prettier-config' }, root, defaultIo);
  assert.deepEqual(plan.files, [...PRETTIER_CONFIGURATIONS, ...PRETTIER_IGNORE_FILES]);
  assert.equal(plan.configKey, true);
  assert.deepEqual(withoutPrettier({ name: 'app', prettier: '@scope/prettier-config' }, plan), { name: 'app' });
  assert.deepEqual(prettierPlan({}, app(), defaultIo), {
    files: [],
    packages: [],
    kept: [],
    scripts: [],
    configKey: false,
  });
});

test("the .prettierrc.js React Native's template writes is found, and Prettier's packages dropped from either field, every other kept", () => {
  const pkg = {
    dependencies: { react: '19', 'prettier-plugin-tailwindcss': '0.6' },
    devDependencies: { prettier: '2.8.8', 'eslint-config-prettier': '10', '@biomejs/biome': '2' },
  };
  const plan = prettierPlan(pkg, app({ '.prettierrc.js': 'module.exports = {};\n' }), defaultIo);
  assert.deepEqual(plan.files, ['.prettierrc.js']);
  assert.deepEqual(plan.packages, [
    { name: 'prettier-plugin-tailwindcss', field: 'dependencies' },
    { name: 'prettier', field: 'devDependencies' },
  ]);
  assert.deepEqual(withoutPrettier(pkg, plan), {
    dependencies: { react: '19' },
    devDependencies: { 'eslint-config-prettier': '10', '@biomejs/biome': '2' },
  });
});

test('prettier stays while a file other than the Prettier configuration imports it; a plugin never does', () => {
  const pkg = { devDependencies: { prettier: '3', 'prettier-plugin-x': '1' } };
  const root = app({
    'prettier.config.mjs': "import x from 'prettier-plugin-x';\nimport { format } from 'prettier';\n",
    'scripts/codegen.mjs': "import { format } from 'prettier';\nimport x from 'prettier-plugin-x';\n",
  });
  const plan = prettierPlan(pkg, root, defaultIo);
  assert.deepEqual(plan.kept, [{ name: 'prettier', files: ['scripts/codegen.mjs'] }]);
  assert.deepEqual(plan.packages, [{ name: 'prettier-plugin-x', field: 'devDependencies' }]);
  // Imported only by the configuration, which goes: dropped.
  assert.deepEqual(prettierPlan(pkg, app({ 'prettier.config.mjs': "import 'prettier';\n" }), defaultIo).kept, []);
  const plugins = prettierPlan({ devDependencies: { 'prettier-plugin-x': '1' } }, app(), defaultIo, () =>
    assert.fail('the tree was read'),
  );
  assert.deepEqual(
    plugins.packages,
    [{ name: 'prettier-plugin-x', field: 'devDependencies' }],
    'a plugin alone is dropped without reading the tree',
  );
});

test('the scripts that run prettier: the shared command for the name, else the rest, else deleted; an ESLint one not listed', () => {
  const scripts = {
    'check:format': 'prettier --check .',
    format: 'prettier --write .',
    lint: 'eslint . && prettier --check .',
    'check:lint': 'eslint .',
    start: 'expo start',
  };
  assert.deepEqual(prettierPlan({ scripts }, app(), defaultIo).scripts, [
    { name: 'check:format', have: 'prettier --check .', want: SHARED_SCRIPTS['check:format'] },
    { name: 'format', have: 'prettier --write .', want: null },
    { name: 'lint', have: 'eslint . && prettier --check .', want: 'eslint .' },
  ]);
});
