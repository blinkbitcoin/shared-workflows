import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const pkg = JSON.parse(read('./package.json'));

test('every export in @blinkbitcoin/shard-runner exists and is published', () => {
  const targets = Object.values(pkg.exports).flatMap((t) =>
    typeof t === 'string' ? [t] : Object.values(t),
  );
  for (const target of targets) {
    assert.ok(existsSync(new URL(target, import.meta.url)), target);
    const published =
      target === './package.json' ||
      pkg.files.some((entry) => target === `./${entry}` || target.startsWith(`./${entry}/`));
    assert.ok(published, `${target} missing from files`);
  }
});

test('ships README, CHANGELOG, and the repository LICENSE', () => {
  for (const file of ['README.md', 'CHANGELOG.md', 'LICENSE']) {
    assert.ok(pkg.files.includes(file), file);
    assert.ok(existsSync(new URL(`./${file}`, import.meta.url)), file);
  }
  assert.equal(read('./LICENSE'), read('../../LICENSE'));
});

// TypeScript takes `export ... from './x.mjs'` to x.d.mts beside it, and refuses
// a value export from './x.d.mts' (TS2846); only `import type` may name one.
// The declarations are written by hand, so nothing else holds them to it.
test('every declaration names its relative modules the way TypeScript resolves them', () => {
  const declarations = Object.values(pkg.exports).flatMap((t) => (typeof t === 'string' ? [] : [t.types]));
  assert.ok(declarations.length > 0, 'no declaration among the exports');
  for (const file of declarations) {
    const statements = read(file).match(/^(?:import|export)\b[^;]*?\bfrom\s+'\.[^']*'/gm) ?? [];
    for (const statement of statements) {
      const specifier = statement.match(/'([^']+)'$/)[1];
      const base = new URL(file, import.meta.url);
      const target = new URL(specifier, base);
      if (specifier.endsWith('.d.mts')) {
        assert.match(statement, /^(?:import|export) type\b/, `${file}: ${statement} - a value export names the .mjs`);
        assert.ok(existsSync(target), `${file}: ${specifier} does not exist`);
      } else {
        assert.ok(specifier.endsWith('.mjs'), `${file}: ${specifier} names neither a .mjs nor a .d.mts`);
        assert.ok(existsSync(target), `${file}: ${specifier} does not exist`);
        assert.ok(existsSync(new URL(specifier.replace(/\.mjs$/, '.d.mts'), base)), `${file}: ${specifier} has no .d.mts beside it`);
      }
    }
  }
});
