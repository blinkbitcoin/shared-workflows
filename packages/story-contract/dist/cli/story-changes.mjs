import path from 'node:path';
import { toText } from '../domain/text.mjs';
/*
 * What changed since a commit, as git tells it: every tracked file that differs in the
 * working tree, with what it held then and holds now. Paths are from the directory
 * story-contract runs in, the app's root; one outside it starts with `../`.
 */
/** How many files are asked of git at once: a process each. */
const AT_ONCE = 16;
/** Git's answer; anything else is a failure, never an answer of nothing. */
const git = async ({ runner, cwd }, ...args) => {
    const { code, stdout } = await runner.run('git', args, { cwd });
    if (code !== 0)
        throw new Error(`git ${args[0]} ended with ${code}`);
    return stdout;
};
/** `M`, `a.ts`, `A`, `b.ts`, … as pairs of a status and a name. */
const pairsOf = (fields) => fields.flatMap((field, at) => (at % 2 === 0 ? [[field, fields[at + 1] ?? '']] : []));
const readNow = async ({ fs }, file) => {
    const bytes = await fs.read(file);
    if (bytes === null)
        throw new Error(`${file} cannot be read`);
    return toText(bytes);
};
const changes = async (runtime, commit) => {
    const root = (await git(runtime, 'rev-parse', '--show-toplevel')).trim();
    const prefix = (await git(runtime, 'rev-parse', '--show-prefix')).trim();
    const here = path.posix.join('/', prefix);
    // Without renames: a file that moved is one that went and one that came.
    const how = ['--name-status', '--no-renames', '--no-relative', '-z'];
    const listed = pairsOf((await git(runtime, 'diff', ...how, commit)).split('\0').slice(0, -1));
    const change = async ([status, name]) => ({
        path: path.posix.relative(here, path.posix.join('/', name)),
        before: status === 'A' ? null : await git(runtime, 'show', `${commit}:${name}`),
        after: status === 'D' ? null : await readNow(runtime, path.join(root, name)),
    });
    const found = [];
    for (let at = 0; at < listed.length; at += AT_ONCE)
        found.push(...(await Promise.all(listed.slice(at, at + AT_ONCE).map(change))));
    return found;
};
/** The changes, or null when they cannot all be told: no commit, a submodule, a folder's link. */
export const changesSince = async (runtime, commit) => {
    try {
        return await changes(runtime, commit);
    }
    catch {
        return null;
    }
};
