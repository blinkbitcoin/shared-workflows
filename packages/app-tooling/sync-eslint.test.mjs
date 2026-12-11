// lib/sync-eslint.mjs: what sync-tooling removes of ESLint from an app.
// Covered: which packages are ESLint's only, scoped ones included,
// eslint-plugin-expo kept, and the parsers ESLint alone reads; every
// configuration name found, flat and legacy, with .eslintignore; the
// eslintConfig key in package.json found and dropped; packages in either field; globals dropped when only
// the configuration imports it, kept for each import form elsewhere, and the
// tree not read without it; the source walk's skipped directories, dot
// directories, other files and a missing root; an unreadable listed file; and
// withoutEslint leaving every other package; the scripts that run eslint,
// each separator kept, a script left with nothing deleted, and a script that
// only names eslint in another word left alone.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { defaultIo } from './bin/check-contract.mjs';
import { ESLINT_CONFIGURATIONS, eslintPlan, eslintScripts, isEslintOnly, sourceFiles, withEslintScripts, withoutEslint, withoutEslintCalls } from './lib/sync-eslint.mjs';
import { SHARED_FIX_SCRIPTS, SHARED_SCRIPTS } from './lib/sync-scripts.mjs';

const scratch = mkdtempSync(path.join(tmpdir(), 'sync-eslint-'));
after(() => rmSync(scratch, { recursive: true, force: true }));
let count = 0;
/** An app directory holding `files` (relative path to text). */
function app(files = {}) {
  const root = path.join(scratch, String(count++));
  mkdirSync(root, { recursive: true });
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  }
  return root;
}

test('the packages only ESLint uses, and eslint-plugin-expo kept for the oxlint preset', () => {
  for (const name of ['eslint', 'globals', 'eslint-config-expo', 'eslint-plugin-react', '@eslint/js', '@react-native/eslint-config', '@scope/eslint-plugin', '@scope/eslint-plugin-rules', '@typescript-eslint/parser', '@typescript-eslint/eslint-plugin', 'typescript-eslint', '@babel/eslint-parser', '@babel/eslint-plugin']) {
    assert.equal(isEslintOnly(name), true, name);
  }
  for (const name of ['eslint-plugin-expo', 'oxlint', '@biomejs/biome', 'typescript-eslint-parser', '@scope/eslintish', '@scope/eslint-configurator', '@babel/core', 'typescript', 'typescript-eslint-parser']) {
    assert.equal(isEslintOnly(name), false, name);
  }
});

// React Native's own template (npx @react-native-community/cli init) still
// writes the legacy .eslintrc.js; a bare app adopted from it kept that file
// while every flat name was removed.
test('the legacy configuration React Native\'s template writes is found and removed', () => {
  assert.deepEqual(eslintPlan({}, app({ '.eslintrc.js': 'module.exports = {};\n' }), defaultIo).files, ['.eslintrc.js']);
});

// React Native's template also leaves .eslintignore beside .eslintrc.js, and an
// older app may keep its rules under package.json's eslintConfig: both outlive
// ESLint unless removed with it. .eslintignore is no copy of the lint rules, so
// it is deleted but not a contract row of its own.
test('.eslintignore is deleted, and package.json loses its eslintConfig', () => {
  const plan = eslintPlan({ eslintConfig: { extends: 'x' }, name: 'app' }, app({ '.eslintrc.js': '', '.eslintignore': 'node_modules\n' }), defaultIo);
  assert.deepEqual(plan.files, ['.eslintrc.js', '.eslintignore']);
  assert.equal(plan.configKey, true);
  assert.deepEqual(withoutEslint({ eslintConfig: { extends: 'x' }, name: 'app' }, plan), { name: 'app' });
  assert.deepEqual(withoutEslint({ name: 'app' }, { ...plan, configKey: false }), { name: 'app' });
});

test('every configuration name ESLint reads, flat and legacy, is found and removed', () => {
  const root = app(Object.fromEntries(ESLINT_CONFIGURATIONS.map((name) => [name, ''])));
  assert.deepEqual(eslintPlan({}, root, defaultIo).files, ESLINT_CONFIGURATIONS);
  assert.deepEqual(eslintPlan({}, app(), defaultIo), { files: [], packages: [], kept: [], scripts: [], configKey: false });
});

test('ESLint packages are dropped from either field, every other package kept', () => {
  const pkg = {
    dependencies: { react: '19', 'eslint-plugin-react': '7' },
    devDependencies: { eslint: '9', 'eslint-config-expo': '10', globals: '16', 'eslint-plugin-expo': '1', oxlint: '1' },
  };
  const root = app({ 'eslint.config.mjs': "import globals from 'globals';\n", 'src/a.ts': 'export const a = 1;\n' });
  const plan = eslintPlan(pkg, root, defaultIo);
  assert.deepEqual(plan.packages, [
    { name: 'eslint-plugin-react', field: 'dependencies' },
    { name: 'eslint', field: 'devDependencies' },
    { name: 'eslint-config-expo', field: 'devDependencies' },
    { name: 'globals', field: 'devDependencies' },
  ]);
  assert.deepEqual(plan.kept, []);
  assert.deepEqual(withoutEslint(pkg, plan), {
    dependencies: { react: '19' },
    devDependencies: { 'eslint-plugin-expo': '1', oxlint: '1' },
  });
  assert.deepEqual(pkg.devDependencies.eslint, '9', 'the given package.json is left as it was');
});

test('globals stays while a file other than the ESLint configuration imports it, in any form', () => {
  const pkg = { devDependencies: { eslint: '9', globals: '16' } };
  for (const text of ["import globals from 'globals';", 'const g = require("globals");', "const g = await import('globals');", "import 'globals';", "export { default } from 'globals';"]) {
    const plan = eslintPlan(pkg, app({ 'scripts/browser.mjs': text }), defaultIo);
    assert.deepEqual(plan.kept, [{ name: 'globals', files: ['scripts/browser.mjs'] }], text);
    assert.deepEqual(plan.packages, [{ name: 'eslint', field: 'devDependencies' }], text);
  }
  // A package whose name only starts with globals is another package.
  assert.deepEqual(eslintPlan(pkg, app({ 'a.ts': "import x from 'globals-extra';" }), defaultIo).kept, []);
});

test('the TypeScript ESLint packages stay while a file other than the ESLint configuration imports them, a subpath too', () => {
  const pkg = {
    devDependencies: { eslint: '9', 'typescript-eslint': '8', '@typescript-eslint/typescript-estree': '8', '@typescript-eslint/utils': '8', '@typescript-eslint/parser': '8' },
  };
  const root = app({
    'eslint.config.mjs': "import tseslint from 'typescript-eslint';\nimport parser from '@typescript-eslint/parser';\n",
    'scripts/codegen.mjs': "import { parse } from '@typescript-eslint/typescript-estree';\n",
    'scripts/rules.ts': "import { ESLintUtils } from '@typescript-eslint/utils/eslint-utils';\nconst t = require('typescript-eslint');\n",
  });
  const plan = eslintPlan(pkg, root, defaultIo);
  assert.deepEqual(plan.kept, [
    { name: 'typescript-eslint', files: ['scripts/rules.ts'] },
    { name: '@typescript-eslint/typescript-estree', files: ['scripts/codegen.mjs'] },
    { name: '@typescript-eslint/utils', files: ['scripts/rules.ts'] },
  ]);
  // Imported only by the ESLint configuration, which goes: dropped.
  assert.deepEqual(plan.packages, [
    { name: 'eslint', field: 'devDependencies' },
    { name: '@typescript-eslint/parser', field: 'devDependencies' },
  ]);
});

test('the tree is not read when the app has no package that another file may import', () => {
  const plan = eslintPlan({ devDependencies: { eslint: '9' } }, app(), defaultIo, () => assert.fail('the tree was read'));
  assert.deepEqual(plan.kept, []);
});

test('a listed file that cannot be read imports nothing', () => {
  const plan = eslintPlan({ dependencies: { globals: '16' } }, app(), defaultIo, () => ['gone.ts']);
  assert.deepEqual(plan.packages, [{ name: 'globals', field: 'dependencies' }]);
});

test('the source walk reads source files only, outside installed, native, output and dot directories', () => {
  const root = app({
    'App.tsx': '',
    'src/a/b.cjs': '',
    'src/readme.md': '',
    'node_modules/x/index.js': '',
    'ios/a.js': '',
    'android/a.js': '',
    'dist/a.js': '',
    'build/a.js': '',
    'coverage/a.js': '',
    '.workflows/a.js': '',
    '.claude/worktrees/x/a.js': '',
  });
  assert.deepEqual(sourceFiles(root).sort(), ['App.tsx', 'src/a/b.cjs']);
  assert.deepEqual(sourceFiles(path.join(root, 'missing')), []);
});

test('a command loses the commands that run eslint, and keeps the separators of the rest', () => {
  const cases = {
    'eslint .': '',
    'biome lint . && eslint .': 'biome lint .',
    'eslint . --fix && tsc --noEmit': 'tsc --noEmit',
    'prettier --check .; eslint . --max-warnings=0; jest': 'prettier --check .; jest',
    'node_modules/.bin/eslint src || echo failed': 'echo failed',
    'pnpm exec eslint . && biome format .': 'biome format .',
    'a;eslint .;': 'a;',
    'biome lint . && eslint-config-check': 'biome lint . && eslint-config-check',
  };
  for (const [command, want] of Object.entries(cases)) assert.equal(withoutEslintCalls(command), want, command);
});

test('the scripts that run eslint: the shared command for the name (fix:lint too), else the rest, else deleted; others not listed', () => {
  const scripts = {
    'check:lint': 'eslint .',
    'fix:lint': 'biome check --write . && eslint . --fix',
    'fix:imports': 'biome check --write . && eslint . --fix',
    'lint:report': 'eslint . -f json',
    'lint:plugins': 'echo eslint-plugin-expo',
    start: 'expo start',
  };
  const changed = eslintScripts(scripts);
  assert.deepEqual(changed, [
    { name: 'check:lint', have: 'eslint .', want: SHARED_SCRIPTS['check:lint'] },
    { name: 'fix:lint', have: 'biome check --write . && eslint . --fix', want: SHARED_FIX_SCRIPTS['fix:lint'] },
    { name: 'fix:imports', have: 'biome check --write . && eslint . --fix', want: 'biome check --write .' },
    { name: 'lint:report', have: 'eslint . -f json', want: null },
  ]);
  assert.deepEqual(eslintPlan({ scripts }, app(), defaultIo).scripts, changed, 'the plan carries them');
  assert.deepEqual(withEslintScripts(scripts, changed), {
    'check:lint': SHARED_SCRIPTS['check:lint'],
    'fix:lint': SHARED_FIX_SCRIPTS['fix:lint'],
    'fix:imports': 'biome check --write .',
    'lint:plugins': 'echo eslint-plugin-expo',
    start: 'expo start',
  });
  assert.equal(scripts['lint:report'], 'eslint . -f json', 'the given scripts are left as they were');
  assert.deepEqual(eslintScripts(), []);
});
