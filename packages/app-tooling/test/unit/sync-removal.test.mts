// lib/sync-removal.mts: what sync-tooling removes of a tool another one
// replaces, read through the tool's description. Covered: the configuration
// and ignore files found, in the description's order; the configuration key
// found and dropped; the tool's packages from either field, every other
// package kept; a package other code may import kept while a file other than
// the configuration imports it, in every import form and a subpath, and one
// whose name only starts with it not counted; the tree not read without such a
// package; an unreadable listed file; the scripts that run the tool; and the
// source walk's skipped directories, dot directories, other files and a
// missing root.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { defaultIo } from '../../src/bin/check-contract.mts';
import { type RemovedTool, removalPlan, sourceFiles, withoutTool } from '../../src/lib/sync-removal.mts';

const scratch = mkdtempSync(path.join(tmpdir(), 'sync-removal-'));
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

/** A tool as sync-tooling describes one: `lint`, its `lint-*` packages, and `lint-shared`, which other code may import. */
const TOOL: RemovedTool = {
  command: 'lint',
  configurations: ['lint.config.js', '.lintrc'],
  ignoreFiles: ['.lintignore'],
  configKey: 'lintConfig',
  isOnly: (name) => name === 'lint' || name.startsWith('lint-'),
  mayBeImported: (name) => name === 'lint-shared',
};

test('the configuration and ignore files the app holds, in the order the tool names them, and the configuration key', () => {
  const plan = removalPlan(
    TOOL,
    { lintConfig: {} },
    app({ '.lintignore': '', '.lintrc': '', 'lint.config.js': '' }),
    defaultIo,
  );
  assert.deepEqual(plan.files, ['lint.config.js', '.lintrc', '.lintignore']);
  assert.equal(plan.configKey, true);
  assert.deepEqual(removalPlan(TOOL, {}, app(), defaultIo), {
    files: [],
    packages: [],
    kept: [],
    scripts: [],
    configKey: false,
  });
});

test("the tool's packages are dropped from either field, every other package and key kept, and the given package.json left as it was", () => {
  const pkg = {
    name: 'app',
    lintConfig: { x: 1 },
    dependencies: { react: '19', 'lint-a': '1' },
    devDependencies: { lint: '9', biome: '2' },
  };
  const plan = removalPlan(TOOL, pkg, app(), defaultIo);
  assert.deepEqual(plan.packages, [
    { name: 'lint-a', field: 'dependencies' },
    { name: 'lint', field: 'devDependencies' },
  ]);
  assert.deepEqual(withoutTool(TOOL, pkg, plan), {
    name: 'app',
    dependencies: { react: '19' },
    devDependencies: { biome: '2' },
  });
  assert.deepEqual(withoutTool(TOOL, { name: 'app' }, { ...plan, packages: [], configKey: false }), { name: 'app' });
  assert.equal(pkg.devDependencies.lint, '9');
  assert.deepEqual(pkg.lintConfig, { x: 1 });
});

test('a package other code may import stays while a file other than the configuration imports it, in any form or a subpath', () => {
  const pkg = { devDependencies: { lint: '9', 'lint-shared': '1' } };
  for (const text of [
    "import s from 'lint-shared';",
    'const s = require("lint-shared");',
    "const s = await import('lint-shared');",
    "import 'lint-shared';",
    "export { default } from 'lint-shared';",
    "import x from 'lint-shared/browser';",
  ]) {
    const plan = removalPlan(
      TOOL,
      pkg,
      app({ 'lint.config.js': "import s from 'lint-shared';", 'scripts/a.mjs': text, 'b.ts': text }),
      defaultIo,
    );
    assert.deepEqual(
      plan.kept.map(({ name, files }) => ({ name, files: files.toSorted() })),
      [{ name: 'lint-shared', files: ['b.ts', 'scripts/a.mjs'] }],
      text,
    );
    assert.deepEqual(plan.packages, [{ name: 'lint', field: 'devDependencies' }], text);
  }
  // Imported only by the configuration, which goes: dropped.
  assert.deepEqual(
    removalPlan(TOOL, pkg, app({ 'lint.config.js': "import s from 'lint-shared';" }), defaultIo).packages,
    [
      { name: 'lint', field: 'devDependencies' },
      { name: 'lint-shared', field: 'devDependencies' },
    ],
  );
  // A package whose name only starts with it is another package.
  assert.deepEqual(removalPlan(TOOL, pkg, app({ 'a.ts': "import x from 'lint-shared-extra';" }), defaultIo).kept, []);
});

test('the tree is not read without a package other code may import, and a listed file that cannot be read imports nothing', () => {
  assert.deepEqual(
    removalPlan(TOOL, { devDependencies: { lint: '9' } }, app(), defaultIo, () => assert.fail('the tree was read'))
      .kept,
    [],
  );
  const plan = removalPlan(TOOL, { dependencies: { 'lint-shared': '1' } }, app(), defaultIo, () => ['gone.ts']);
  assert.deepEqual(plan.packages, [{ name: 'lint-shared', field: 'dependencies' }]);
});

test('the scripts that run the tool are carried, as lib/sync-scripts.mts reads them', () => {
  const plan = removalPlan(TOOL, { scripts: { a: 'lint .', b: 'lint . && tsc', c: 'tsc' } }, app(), defaultIo);
  assert.deepEqual(plan.scripts, [
    { name: 'a', have: 'lint .', want: null },
    { name: 'b', have: 'lint . && tsc', want: 'tsc' },
  ]);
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
  assert.deepEqual(sourceFiles(root).toSorted(), ['App.tsx', 'src/a/b.cjs']);
  assert.deepEqual(sourceFiles(path.join(root, 'missing')), []);
});
