import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { babelChangeReader } from '../../../src/adapters/babel-change-reader.mts';

const read = (path: string, before: string | null, after: string | null) =>
  babelChangeReader.read({ path, before, after });

const NOTHING = { kind: 'nothing' };
const CODE = { kind: 'code' };
const texts = (...phrases: string[]) => ({ kind: 'texts', phrases });

const language = (body: string) =>
  `import type { Translation } from '../types';\nconst en: Translation = ${body};\nexport default en;\n`;

const change = (before: string, after: string) =>
  read('app/i18n/en/index.ts', language(before), language(after));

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

  it('reads a language kept as JSON', () => {
    assert.deepEqual(
      read('i18n/en.json', '{"a":{"b":"One"}}', '{"a":{"b":"Two"}}'),
      texts('One', 'Two'),
    );
  });

  it('reads a language exported as the object itself', () => {
    assert.deepEqual(
      read('en.ts', "export default { a: 'One' };", "export default { a: 'Two' };"),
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
    it(`takes a module with ${what} for code`, () => {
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

  it('sees a changed function, statement and import', () => {
    assert.deepEqual(read('a.ts', 'f(() => 1);', 'f(() => 2);'), CODE);
    assert.deepEqual(read('a.ts', 'let a;', 'let a, b;'), CODE);
    assert.deepEqual(read('a.ts', "import 'a';", "import 'b';"), CODE);
  });

  it('takes for code what it cannot judge', () => {
    assert.deepEqual(read('a.ts', null, 'f();'), CODE);
    assert.deepEqual(read('a.ts', 'f();', null), CODE);
    assert.deepEqual(read('pnpm-lock.yaml', 'a: 1', 'a: 1'), CODE);
    assert.deepEqual(read('a.ts', 'let let', 'f();'), CODE);
    assert.deepEqual(read('package.json', '{"version":1}', '{"version":2}'), CODE);
  });
});
