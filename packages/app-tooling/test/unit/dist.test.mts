import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

/*
 * dist/ is committed: apps install the package from a commit of this repository, where nothing
 * builds it, and Node runs no TypeScript under node_modules. So a change to src/ comes with its
 * build, and the release publishes what is committed. This builds the package again, elsewhere,
 * with the configuration `pnpm build` names, and compares.
 */
const run = promisify(execFile);
const PACKAGE = fileURLToPath(new URL('../..', import.meta.url));
const DIST = path.join(PACKAGE, 'dist');

/** Every file under DIRECTORY, with its text. */
const contentsOf = async (directory: string): Promise<Record<string, string>> => {
  const entries = await readdir(directory, { recursive: true, withFileTypes: true });
  const files = entries
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name))
    .toSorted();
  const texts = files.map(async (file) => [path.relative(directory, file), await readFile(file, 'utf8')] as const);
  return Object.fromEntries(await Promise.all(texts));
};

describe('the committed dist/', async () => {
  const built = await mkdtemp(path.join(tmpdir(), 'app-tooling-dist-'));
  after(() => rm(built, { recursive: true, force: true }));

  it('is what `pnpm build` makes of src/', async () => {
    const { scripts } = JSON.parse(await readFile(path.join(PACKAGE, 'package.json'), 'utf8'));
    const configuration = scripts.build.match(/tsc -p (\S+)/)?.[1];
    assert.ok(configuration, `no "tsc -p" in the build script: ${scripts.build}`);
    const compiler = fileURLToPath(import.meta.resolve('typescript/package.json'));
    const tsc = path.join(path.dirname(compiler), 'bin/tsc');
    await run(process.execPath, [tsc, '-p', configuration, '--outDir', built], { cwd: PACKAGE });
    const [expected, committed] = await Promise.all([contentsOf(built), contentsOf(DIST)]);
    assert.notDeepEqual(expected, {}, 'the build made nothing');
    assert.deepEqual(
      committed,
      expected,
      'dist/ is not the build of src/: run `pnpm build` in packages/app-tooling and commit dist/',
    );
  });

  it('has programs that can be run', async () => {
    const programs = Object.keys(await contentsOf(path.join(DIST, 'bin'))).filter((file) => file.endsWith('.mjs'));
    assert.notDeepEqual(programs, []);
    for (const program of programs) {
      const { mode } = await stat(path.join(DIST, 'bin', program));
      assert.notEqual(mode & 0o111, 0, `dist/bin/${program} is not executable`);
    }
  });

  it('is marked as generated, so a pull request folds it', async () => {
    const { stdout } = await run('git', ['check-attr', 'linguist-generated', 'dist/bin/ports.mjs'], {
      cwd: PACKAGE,
    });
    assert.match(stdout, /linguist-generated: true\n$/);
  });
});
