import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { babelChangeReader } from '../../../src/adapters/babel-change-reader.mts';

const read = (path: string, before: string | null, after: string | null) =>
  babelChangeReader.read({ path, before, after }, false);
const readTexts = (path: string, before: string, after: string) =>
  babelChangeReader.read({ path, before, after }, true);

const NOTHING = { kind: 'nothing' };
const CODE = { kind: 'code' };
const FUNCTIONS = { kind: 'functions' };
const texts = (...phrases: string[]) => ({ kind: 'texts', phrases });

const language = (body: string) =>
  `import type { Translation } from '../types';\nconst en: Translation = ${body};\nexport default en;\n`;

const change = (before: string, after: string) =>
  readTexts('app/i18n/en/index.ts', language(before), language(after));

describe('babelChangeReader: texts', () => {
  it('gives a changed text as it was and as it is', () => {
    assert.deepEqual(
      change(
        "{ Home: { send: 'Send', ask: 'Request' } }",
        "{ Home: { send: 'Pay', ask: 'Request' } }",
      ),
      texts('Send', 'Pay'),
    );
  });

  it('gives an added and a removed text', () => {
    assert.deepEqual(change("{ a: 'One' }", "{ a: 'One', b: 'Two' }"), texts('Two'));
    assert.deepEqual(change("{ a: 'One', b: 'Two' }", "{ a: 'One' }"), texts('Two'));
  });

  it('sees two texts that changed places', () => {
    assert.deepEqual(
      change("{ a: 'One', b: 'Two' }", "{ a: 'Two', b: 'One' }"),
      texts('One', 'Two'),
    );
  });

  it('leaves out what the app fills in, and parts without a letter or a digit', () => {
    assert.deepEqual(
      change("{ a: 'You sent {amount: string}!' }", "{ a: 'Sent {amount: string} to {name}' }"),
      texts('You sent', 'Sent', 'to'),
    );
  });

  it('reads lists, template strings and quoted keys', () => {
    assert.deepEqual(
      change("{ 'a-b': ['One', 'Two'], c: `Three` }", "{ 'a-b': ['One', 'Too'], c: `Four` }"),
      texts('Two', 'Too', 'Three', 'Four'),
    );
  });

  it('finds no phrase in a file of texts of which only the layout changed', () => {
    assert.deepEqual(change("{ a: 'One' }", "{\n  // the first\n  a: 'One',\n}"), texts());
  });

  it('takes a text that is all filled in for code: no story can be found by it', () => {
    assert.deepEqual(change("{ a: '{x} {y}' }", "{ a: '{y} {x}' }"), CODE);
  });

  for (const [way, text] of [
    ['i18next', '{{count}} items'],
    ['i18next, after a word', 'Hello {{name}}'],
    ['i18next, another text', 'See $t(home.title)'],
    ['i18n-js', 'Hello %{name}'],
    ['printf', 'Hello %1$s'],
    ['a plural of typesafe-i18n', '{n:number} item{{s}}'],
    ['a plural of ICU', '{n, plural, one {# item} other {# items}}'],
  ] as const)
    it(`takes a text filled in another way for code: ${way}`, () => {
      assert.deepEqual(change(`{ a: '${text}' }`, `{ a: 'New: ${text}' }`), CODE);
    });

  it('takes a percentage for a text like any other', () => {
    assert.deepEqual(change("{ a: '{fee}% fee' }", "{ a: '5% cost' }"), texts('% fee', '5% cost'));
  });

  it('takes texts beside an import, or a name without a value, for code', () => {
    for (const before of ["import { a } from './a';", 'let a: string;']) {
      const after = `${before} export default { b: 'One' };`;
      assert.deepEqual(readTexts('en.ts', `${before} export default { b: 'Two' };`, after), CODE);
    }
  });

  it('takes for code texts that became something else', () => {
    assert.deepEqual(change("{ a: 'One' }", '{ a: one() }'), CODE);
  });

  it('reads a language kept as JSON', () => {
    assert.deepEqual(
      readTexts('i18n/en.json', '{"a":{"b":"One"}}', '{"a":{"b":"Two"}}'),
      texts('One', 'Two'),
    );
  });

  it('reads a language exported as the object itself', () => {
    assert.deepEqual(
      readTexts('en.ts', "export default { a: 'One' };", "export default { a: 'Two' };"),
      texts('One', 'Two'),
    );
  });

  for (const [what, body] of [
    ['a call', '{ a: name() }'],
    ['a number', '{ a: 1 }'],
    ['a spread', "{ ...other, a: 'One' }"],
    ['a method', "{ a() { return 'One'; } }"],
    ['a computed key', "{ [key]: 'One' }"],
    ['a filled-in template', ['{ a: `One $', '{two}` }'].join('')],
    ['a hole in a list', "{ a: ['One', , 'Two'] }"],
  ] as const)
    it(`takes texts with ${what} for code`, () => {
      assert.deepEqual(change(body, body.replace(/One|1|name|, , /, 'other')), CODE);
    });
});

describe('babelChangeReader: code', () => {
  it('sees no change in types, comments and layout', () => {
    assert.deepEqual(
      read(
        'app/pay.tsx',
        'type A = 1;\nexport const Pay = (a: number) => <Text>{a}</Text>;',
        '// how it is paid\ntype A = 2;\nexport const Pay = (a: string) => (\n  <Text>{a}</Text>\n);',
      ),
      NOTHING,
    );
  });

  it('reads an angle-bracket type in a .ts file, which .tsx has not', () => {
    assert.deepEqual(read('a.ts', 'let a = <A>b;', 'let a = <B>b;'), NOTHING);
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
      'an import of its own',
      'export const f = () => 1;',
      "import { a } from './a'; export const f = () => a();",
    ],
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
    [
      'an element',
      'export const F = () => <A />;',
      "import B from './b'; export const F = () => <B />;",
    ],
    [
      'one more exported function',
      'export const f = () => 1;',
      'export const f = () => 1; export const g = () => 2;',
    ],
  ] as const)
    it(`sees that only what a call does changed: ${what}`, () => {
      assert.deepEqual(read('a.tsx', before, after), FUNCTIONS);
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
      assert.deepEqual(read('a.tsx', before, after), CODE);
    });

  it('takes an object of strings for code when the app does not call it texts', () => {
    assert.deepEqual(
      read('urls.ts', "export default { a: 'x' };", "export default { a: 'y' };"),
      CODE,
    );
    assert.deepEqual(read('babel.config.json', '{"presets":["a"]}', '{"presets":["b"]}'), CODE);
  });

  it('takes for code what it cannot judge', () => {
    assert.deepEqual(read('a.ts', null, 'f();'), CODE);
    assert.deepEqual(read('a.ts', 'f();', null), CODE);
    assert.deepEqual(read('pnpm-lock.yaml', 'a: 1', 'a: 1'), CODE);
    assert.deepEqual(read('a.ts', 'let let', 'f();'), CODE);
    assert.deepEqual(read('package.json', '{"version":1}', '{"version":2}'), CODE);
  });
});
