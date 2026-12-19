import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { describe, it } from 'node:test';

/*
 * release-please writes CHANGELOG.md in its own Markdown (`*` bullets, blank lines between
 * them), which the package's Biome formatter rewrites. Checked, it fails `pnpm lint`, so the
 * release PR's CI and the publish job's `make test-story-contract` could never pass: the
 * first release PR, story-contract 0.1.0, did exactly that.
 */
describe('biome.json', () => {
  it('leaves out the CHANGELOG.md release-please writes', async () => {
    const config = JSON.parse(await readFile(new URL('../../biome.json', import.meta.url), 'utf8'));
    assert.ok(
      config.files.includes.includes('!CHANGELOG.md'),
      `files.includes is ${JSON.stringify(config.files.includes)}`,
    );
  });
});
