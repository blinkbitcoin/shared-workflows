// lib/sync-tsconfig.mts: what TypeScript 7 refuses in an app's tsconfig.json.
// Covered: comments and trailing commas parse, inside strings left alone; no
// file; a file that is not JSON; no compilerOptions; baseUrl; paths targets
// that are relative, absolute, bare, in a list or a lone string.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { defaultIo } from '../../src/bin/check-contract.mts';
import { parseTsconfig, TSCONFIG, tsconfigManual } from '../../src/lib/sync-tsconfig.mts';

const scratch = mkdtempSync(path.join(tmpdir(), 'sync-tsconfig-'));
after(() => rmSync(scratch, { recursive: true, force: true }));
let count = 0;
function app(text?: string) {
  const root = path.join(scratch, String(count++));
  mkdirSync(root, { recursive: true });
  if (text !== undefined) writeFileSync(path.join(root, TSCONFIG), text);
  return root;
}
const manual = (text?: string) => tsconfigManual(app(text), defaultIo);

test('parseTsconfig reads comments and trailing commas, and leaves strings alone', () => {
  assert.deepEqual(parseTsconfig('{ // a\n "a": ["x,]", "y//z",], /* b */ "b": { "c": 1, }, }'), {
    a: ['x,]', 'y//z'],
    b: { c: 1 },
  });
});

test('no tsconfig.json needs nothing', () => {
  assert.deepEqual(manual(undefined), []);
});

test('a tsconfig.json TypeScript cannot read is a step of its own', () => {
  const [line, ...rest] = manual('{ "compilerOptions": ');
  assert.match(line as string, /^tsconfig\.json is not JSON with comments \(.+\): fix it so TypeScript can read it$/);
  assert.deepEqual(rest, []);
});

test('a tsconfig.json without compilerOptions, or with TypeScript 7 forms, needs nothing', () => {
  assert.deepEqual(manual('{ "extends": "expo/tsconfig.base" }'), []);
  assert.deepEqual(manual('{ "compilerOptions": { "strict": true } }'), []);
  assert.deepEqual(
    manual('{ "compilerOptions": { "paths": { "@/*": ["./src/*"], "up/*": ["../shared/*"], "abs": "/opt/x" } } }'),
    [],
  );
});

test('baseUrl and each bare paths target are a step each', () => {
  assert.deepEqual(
    manual(
      '{\n  // the template, before TypeScript 7\n  "compilerOptions": { "baseUrl": ".", "paths": { "@/*": ["src/*", "./ok/*"], "lone": "lib/lone", }, },\n}',
    ),
    [
      "tsconfig.json sets baseUrl, which TypeScript 7 removed: delete it and start each paths target with ./ (resolved from tsconfig.json's directory)",
      'tsconfig.json\'s paths entry "@/*" points at "src/*", which TypeScript 7 refuses: write it "./src/*"',
      'tsconfig.json\'s paths entry "lone" points at "lib/lone", which TypeScript 7 refuses: write it "./lib/lone"',
    ],
  );
});
