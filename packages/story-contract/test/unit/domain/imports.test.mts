import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { FileChange } from '../../../src/domain/affected.mts';
import { explained } from '../../../src/domain/imports.mts';

const HERE = 'app/send/send.tsx';
const change = (path: string, before: string | null, after: string | null): FileChange => ({
  path,
  before,
  after,
});
/** Whether `file`, which is new, is explained by `HERE` having come to import `name`. */
const byImport = (file: string, name: string): boolean =>
  explained([change(HERE, '', `import { a } from '${name}';`), change(file, null, '')]).has(file);

describe('explained', () => {
  it('finds a new module by the import that came with it, as each is written', () => {
    for (const [file, name] of [
      ['app/send/fee.ts', './fee'],
      ['app/send/fee.ts', './fee.ts'],
      ['app/fee/index.tsx', '../fee'],
      ['app/fee/index.tsx', '../fee/index'],
      ['app/fee.ts', '.././fee'],
      ['app/fee/fee.ts', '@app/fee/fee'],
      ['app/fee/index.ts', '@app/fee'],
    ] as const)
      assert.ok(byImport(file, name), `${name} is ${file}`);
    for (const [file, name] of [
      ['app/send/fee.ts', './coffee'],
      ['app/send/fee.ts', '../fee'],
      ['app/send/fee.ts', 'fee'],
      ['app/coffee.ts', '@app/fee'],
      ['app/fee.yaml', '../fee.yaml'],
    ] as const)
      assert.ok(!byImport(file, name), `${name} is not ${file}`);
  });

  it('reads every way to import', () => {
    for (const source of ["import './a'", "require('./a')", "import('./a')", 'export * from "./a"'])
      assert.deepEqual(
        [...explained([change('x.ts', '', source), change('a.ts', null, '')])],
        ['a.ts'],
        source,
      );
  });

  it('finds a module that went by the import that went with it', () => {
    const changes = [change('x.ts', "import './a'", ''), change('a.ts', '', null)];
    assert.deepEqual([...explained(changes)], ['a.ts']);
  });

  it('follows new modules to those they import, in any order', () => {
    const changes = [
      change('c.ts', null, ''),
      change('b.ts', null, "import './c'"),
      change('x.ts', '', "import './b'"),
    ];
    assert.deepEqual([...explained(changes)].toSorted(), ['b.ts', 'c.ts']);
  });

  it('does not take for explained what an import that was there may now lead to', () => {
    const both = "import './a'";
    assert.equal(
      explained([change('x.ts', both, `${both};f()`), change('a.ts', null, '')]).size,
      0,
    );
  });

  it('nor two new modules that import each other, and nothing else does', () => {
    const changes = [change('a.ts', null, "import './b'"), change('b.ts', null, "import './a'")];
    assert.equal(explained(changes).size, 0);
  });

  it('nor what is loaded for one phone, or in place of a package', () => {
    for (const file of [
      'a.ios.ts',
      'a.android.tsx',
      'a.native.js',
      '__mocks__/a.ts',
      'b/__mocks__/a.ts',
    ])
      assert.equal(
        explained([
          change('x.ts', '', "import './a'; import './a.ios'; import './__mocks__/a'"),
          change(file, null, ''),
        ]).size,
        0,
        file,
      );
  });
});
