import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

/*
 * dist/ is committed: an app may install the package from a commit of this repository, where
 * nothing builds it, and Node runs no TypeScript under node_modules. So a change to src/ comes
 * with its build, and the release publishes what is committed. This builds the package again,
 * elsewhere, with the configurations `pnpm build` names, and compares.
 */
const run = promisify(execFile);
const PACKAGE = fileURLToPath(new URL('../..', import.meta.url));
const DIST = path.join(PACKAGE, 'dist');

const filesIn = async (directory: string): Promise<string[]> =>
  (await readdir(directory, { recursive: true, withFileTypes: true }))
    .filter((entry) => entry.isFile())
    .map((entry) => path.relative(directory, path.join(entry.parentPath, entry.name)))
    .toSorted();

describe('the committed dist/', async () => {
  const built = await mkdtemp(path.join(tmpdir(), 'story-contract-dist-'));
  after(() => rm(built, { recursive: true, force: true }));

  it('is what `pnpm build` makes of src/', async () => {
    const { scripts } = JSON.parse(await readFile(path.join(PACKAGE, 'package.json'), 'utf8'));
    const configurations = [...scripts.build.matchAll(/tsc -p (\S+)/g)].map((match) => match[1]);
    assert.notEqual(configurations.length, 0, `no "tsc -p" in the build script: ${scripts.build}`);
    const compiler = fileURLToPath(import.meta.resolve('typescript/package.json'));
    const tsc = path.join(path.dirname(compiler), 'bin/tsc');
    await Promise.all(
      configurations.map((configuration) =>
        run(process.execPath, [tsc, '-p', configuration, '--outDir', built], { cwd: PACKAGE }),
      ),
    );

    const [expected, committed] = await Promise.all([filesIn(built), filesIn(DIST)]);
    const inBoth = expected.filter((file) => committed.includes(file));
    const same = await Promise.all(
      inBoth.map(async (file) =>
        (await readFile(path.join(built, file))).equals(await readFile(path.join(DIST, file))),
      ),
    );
    assert.deepEqual(
      {
        missing: expected.filter((file) => !committed.includes(file)),
        leftOver: committed.filter((file) => !expected.includes(file)),
        outOfDate: inBoth.filter((_file, index) => !same[index]),
      },
      { missing: [], leftOver: [], outOfDate: [] },
      'dist/ is not the build of src/: run `pnpm build` in packages/story-contract and commit dist/',
    );
  });

  it('has a program that can be run', async () => {
    const { mode } = await stat(path.join(DIST, 'cli/main.mjs'));
    assert.notEqual(mode & 0o111, 0, 'dist/cli/main.mjs is not executable');
  });

  it('is marked as generated, so a pull request folds it', async () => {
    const { stdout } = await run('git', ['check-attr', 'linguist-generated', 'dist/cli/main.mjs'], {
      cwd: PACKAGE,
    });
    assert.match(stdout, /linguist-generated: true\n$/);
  });
});
