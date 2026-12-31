import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { babelChangeReader } from '../../../src/adapters/babel-change-reader.mts';

const read = (path: string, before: string, after: string) =>
  babelChangeReader.read({ path, before, after });

describe('babelChangeReader', () => {
  it('sees no change in types, comments and layout', () => {
    assert.equal(
      read(
        'app/pay.tsx',
        'type A = 1;\nexport const Pay = (a: number) => <Text>{a}</Text>;',
        '// how it is paid\ntype A = 2;\nexport const Pay = (a: string) => (\n  <Text>{a}</Text>\n);',
      ),
      'nothing',
    );
  });

  it('reads an angle-bracket type in a .ts file, which .tsx has not', () => {
    assert.equal(read('a.ts', 'let a = <A>b;', 'let a = <B>b;'), 'nothing');
  });

  for (const [what, before, after] of [
    ['a function', 'export const f = () => 1;', 'export const f = () => 2;'],
    ['its parameters', 'export function f(a) {}', 'export function f(a = 2) {}'],
    [
      'a function handed to another',
      'export const F = memo(() => 1);',
      'export const F = memo(() => 2);',
    ],
    ['a method', 'export class A { go() { return 1; } }', 'export class A { go() { return 2; } }'],
    [
      'one name more of an import that loading uses too',
      "import { a } from './a'; export const X = a; export const f = () => 1;",
      "import { a, b } from './a'; export const X = a; export const f = () => b;",
    ],
    [
      'a value of its own',
      'const LIMIT = 5; export const f = () => LIMIT;',
      'const LIMIT = 6; export const f = () => LIMIT;',
    ],
    [
      'a name without a value',
      'export const f = () => 1;',
      'let last; export const f = () => (last = 1);',
    ],
    [
      'a function of its own',
      'export default function f() {}',
      'function g() {} export default function f() { g(); }',
    ],
    ['an element', 'export const F = () => <A />;', 'export const F = () => <A big />;'],
    [
      'one more exported function',
      'export const f = () => 1;',
      'export const f = () => 1; export const g = () => 2;',
    ],
  ] as const)
    it(`sees that only what a call does changed: ${what}`, () => {
      assert.equal(read('a.tsx', before, after), 'functions');
    });

  for (const [what, before, after] of [
    [
      'an exported value',
      'export const LIMIT = 5; export const f = () => 1;',
      'export const LIMIT = 0; export const f = () => 1;',
    ],
    ['a value exported by name', 'const A = 5; export { A };', 'const A = 6; export { A };'],
    [
      'a value another is made of',
      'const A = 5; export const B = [A];',
      'const A = 6; export const B = [A];',
    ],
    ['a call', 'f(() => 1);', 'g(() => 1);'],
    [
      'a value a call gives',
      'const a = make(1); export const f = () => a;',
      'const a = make(2); export const f = () => a;',
    ],
    [
      'several values of one',
      'const { a } = b(1); export const f = () => a;',
      'const { a } = b(2); export const f = () => a;',
    ],
    [
      'an import of another module, which then loads too',
      'export const f = () => 1;',
      "import { a } from './a'; export const f = () => a();",
    ],
    [
      'the name of a method, worked out as it loads',
      "const K = 'a'; export const h = { [K]() {} };",
      "const K = 'b'; export const h = { [K]() {} };",
    ],
    [
      'the name of a method of a class',
      "const K = 'a'; export class A { [K]() {} }",
      "const K = 'b'; export class A { [K]() {} }",
    ],
    [
      'what elements are made with, said in a comment',
      '/** @jsxImportSource a */ export const F = () => <A />;',
      '/** @jsxImportSource b */ export const F = () => <A />;',
    ],
    ['an import for what it does', "import './a';", "import './b';"],
    [
      'an import loading uses',
      "import { a } from './a'; export const x = a();",
      "import { a } from './b'; export const x = a();",
    ],
    [
      'an import passed on',
      "import { a } from './a'; export { a };",
      "import { a } from './b'; export { a };",
    ],
    ['a passed-on export', "export { a } from './a';", "export { a } from './b';"],
    ['a field of a class', 'export class A { n = 5; }', 'export class A { n = 6; }'],
    [
      'an enum',
      'export enum E { A = 1 } export const f = () => 1;',
      'export enum E { A = 2 } export const f = () => 1;',
    ],
    ['what a function becomes', 'export const f = () => 1;', 'export const f = memo(() => 1);'],
    [
      'a mock',
      "jest.mock('a', () => ({ b: () => 1 }));",
      "jest.mock('a', () => ({ b: () => 2 }));",
    ],
    [
      'a function a mock is made with',
      "function m() { return 1; } jest.mock('a', () => m());",
      "function n() { return 1; } jest.mock('a', () => n());",
    ],
    [
      'a function wrapped by name',
      'const f = () => 1; export const F = memo(f);',
      'const f = () => 1; export const F = other(f);',
    ],
  ] as const)
    it(`takes for code what any story may see: ${what}`, () => {
      assert.equal(read('a.tsx', before, after), 'code');
    });

  it("takes the app's texts for code: any story may show one", () => {
    assert.equal(read('en.ts', "export default { a: 'x' };", "export default { a: 'y' };"), 'code');
  });

  it('takes for code what it cannot judge', () => {
    assert.equal(read('pnpm-lock.yaml', 'a: 1', 'a: 1'), 'code');
    assert.equal(read('a.ts', 'let let', 'f();'), 'code');
    assert.equal(read('package.json', '{"version":1}', '{"version":2}'), 'code');
  });
});
