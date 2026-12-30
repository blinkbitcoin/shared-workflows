import path from 'node:path';
import type { FileChange } from '../domain/affected.mts';
import { toText } from '../domain/text.mts';
import type { Runtime } from './runtime.mts';

/*
 * What changed since a commit, as git tells it: every tracked file that differs in the
 * working tree, with what it held then and holds now. Paths are from the directory
 * story-contract runs in, the app's root; one outside it starts with `../`.
 */

const git = async ({ runner, cwd }: Runtime, ...args: string[]): Promise<string | null> => {
  const { code, stdout } = await runner.run('git', args, { cwd });
  return code === 0 ? stdout : null;
};

/** The changes, or null when git cannot say: no repository, or not the commit. */
export const changesSince = async (
  runtime: Runtime,
  commit: string,
): Promise<FileChange[] | null> => {
  const top = await git(runtime, 'rev-parse', '--show-toplevel');
  // Without renames: a file that moved is one that went and one that came.
  const names = await git(runtime, 'diff', '--name-only', '--no-renames', '-z', commit);
  const prefix = await git(runtime, 'rev-parse', '--show-prefix');
  if (top === null || names === null || prefix === null) return null;
  const root = top.trim();
  const here = path.posix.join('/', prefix.trim());
  return Promise.all(
    names
      .split('\0')
      .filter((name) => name !== '')
      .map(async (name) => {
        const after = await runtime.fs.read(path.join(root, name));
        return {
          path: path.posix.relative(here, path.posix.join('/', name)),
          before: await git(runtime, 'show', `${commit}:${name}`),
          after: after === null ? null : toText(after),
        };
      }),
  );
};
