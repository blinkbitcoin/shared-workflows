import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

const PACKAGE = new URL('../../', import.meta.url);
const read = (file: string): string => readFileSync(new URL(file, PACKAGE), 'utf8');

type Manifest = {
  readonly bin: Readonly<Record<string, string>>;
  readonly files: readonly string[];
  readonly exports: Readonly<Record<string, string | Readonly<Record<string, string>>>>;
  readonly dependencies?: unknown;
};
const manifest: Manifest = JSON.parse(read('package.json'));

describe('the package', () => {
  it('publishes every file its exports and its program name', () => {
    const targets = Object.values(manifest.exports).flatMap((target) =>
      typeof target === 'string' ? [target] : Object.values(target),
    );
    for (const target of [...targets, ...Object.values(manifest.bin)]) {
      assert.ok(existsSync(new URL(target, PACKAGE)), `${target} does not exist`);
      const published =
        target === './package.json' ||
        manifest.files.some((entry) => target.startsWith(`./${entry}/`));
      assert.ok(published, `${target} is missing from files`);
    }
  });

  it('ships README, CHANGELOG and the repository LICENSE', () => {
    for (const file of ['README.md', 'CHANGELOG.md', 'LICENSE']) {
      assert.ok(manifest.files.includes(file), file);
      assert.ok(existsSync(new URL(file, PACKAGE)), file);
    }
    assert.equal(read('LICENSE'), read('../../LICENSE'));
  });

  it('needs no other package, in its code or in its types', () => {
    assert.equal(manifest.dependencies, undefined);
    const types = Object.values(manifest.exports).flatMap((target) =>
      typeof target === 'string' ? [] : [target.types ?? assert.fail('an export has no types')],
    );
    for (const file of types) {
      assert.doesNotMatch(read(file), /\bfrom '(?!\.)|<reference|NodeJS\./, file);
    }
  });
});
