import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { build, rewriteImports } from './build.mjs';

const here = import.meta.dirname;
const scratch = mkdtempSync(path.join(tmpdir(), 'app-tooling-build-'));
after(() => rmSync(scratch, { recursive: true, force: true }));

test('a relative import of a TypeScript file names the JavaScript it is built to; nothing else changes', () => {
  assert.equal(rewriteImports("import { a } from '../lib/platforms.mts';"), "import { a } from '../lib/platforms.mjs';");
  assert.equal(rewriteImports('const b = await import("./b.cts");'), 'const b = await import("./b.cjs");');
  assert.equal(rewriteImports("export * from './c.ts';"), "export * from './c.js';");
  for (const unchanged of ["import x from 'typescript';", "import y from './y.mjs';", "new URL('../../versions.json', import.meta.url)", "import z from 'pkg/z.mts';"]) {
    assert.equal(rewriteImports(unchanged), unchanged);
  }
});

/** A package with one TypeScript module, one JavaScript program and one JavaScript module with its own declaration. */
function fixturePackage(name) {
  const root = path.join(scratch, name);
  mkdirSync(path.join(root, 'src', 'bin'), { recursive: true });
  mkdirSync(path.join(root, 'src', 'lib'), { recursive: true });
  writeFileSync(path.join(root, 'src', 'lib', 'typed.mts'), 'export const typed: number = 1;\n');
  writeFileSync(path.join(root, 'src', 'lib', 'declared.mjs'), "import { typed } from './typed.mts';\nexport const declared = typed + 1;\n");
  writeFileSync(path.join(root, 'src', 'lib', 'declared.d.mts'), 'export const declared: number;\n');
  writeFileSync(path.join(root, 'src', 'bin', 'tool.mjs'), "#!/usr/bin/env node\nimport { declared } from '../lib/declared.mjs';\nconsole.log(declared);\n");
  writeFileSync(
    path.join(root, 'tsconfig.build.json'),
    JSON.stringify({
      compilerOptions: { target: 'es2024', module: 'nodenext', moduleResolution: 'nodenext', types: [], rootDir: 'src', outDir: 'dist', allowJs: true, declaration: true, rewriteRelativeImportExtensions: true, strict: true, skipLibCheck: true },
      include: ['src'],
    }),
  );
  mkdirSync(path.join(root, 'node_modules', '.bin'), { recursive: true });
  symlinkSync(path.join(here, 'node_modules', '.bin', 'tsc'), path.join(root, 'node_modules', '.bin', 'tsc'));
  mkdirSync(path.join(root, 'dist'));
  writeFileSync(path.join(root, 'dist', 'stale.mjs'), 'a file the source no longer has\n');
  return root;
}

test('build compiles src/ into dist/ at the same depth, copies a declared JavaScript module with its imports rewritten, and makes the programs executable', () => {
  const root = fixturePackage('in-process');
  build(root);
  assert.equal(existsSync(path.join(root, 'dist', 'stale.mjs')), false, 'dist/ was not emptied first');
  assert.match(readFileSync(path.join(root, 'dist', 'lib', 'typed.mjs'), 'utf8'), /export const typed = 1;/);
  assert.equal(readFileSync(path.join(root, 'dist', 'lib', 'declared.mjs'), 'utf8'), "import { typed } from './typed.mjs';\nexport const declared = typed + 1;\n");
  assert.equal(readFileSync(path.join(root, 'dist', 'lib', 'declared.d.mts'), 'utf8'), 'export const declared: number;\n');
  assert.ok((statSync(path.join(root, 'dist', 'bin', 'tool.mjs')).mode & 0o111) !== 0, 'the program is not executable');
  assert.equal(execFileSync(process.execPath, [path.join(root, 'dist', 'bin', 'tool.mjs')], { encoding: 'utf8' }), '2\n');
});

test('build runs the compiler it is given, with the package tsconfig.build.json', () => {
  const root = fixturePackage('given-compiler');
  const calls = [];
  assert.throws(
    () =>
      build(root, {
        tsc: '/opt/tsc',
        run: (...args) => {
          calls.push(args);
          throw new Error('compiler failed');
        },
      }),
    /compiler failed/,
  );
  assert.deepEqual(calls, [['/opt/tsc', ['-p', path.join(root, 'tsconfig.build.json')], { stdio: 'inherit' }]]);
});

test('as a program it builds the package directory it is given', () => {
  const root = fixturePackage('program');
  execFileSync(process.execPath, [path.join(here, 'build.mjs'), root], { stdio: 'pipe' });
  assert.ok(existsSync(path.join(root, 'dist', 'lib', 'declared.mjs')));
});
