import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fail } from '../domain/errors.mjs';
const errorCode = (error) => error.code;
/** Runs the operation, answering `fallback` when the path does not exist. */
const unlessMissing = async (operation, fallback) => {
    try {
        return await operation();
    }
    catch (error) {
        if (errorCode(error) === 'ENOENT')
            return fallback;
        throw error;
    }
};
const toPosix = (relative) => relative.split(path.sep).join('/');
const listFiles = async (directory) => {
    const entries = await readdir(directory, { recursive: true, withFileTypes: true });
    return entries
        .filter((entry) => entry.isFile())
        .map((entry) => toPosix(path.relative(directory, path.join(entry.parentPath, entry.name))))
        .toSorted();
};
/** Only a directory makeTempDir made is ever deleted recursively. */
const assertTemp = (directory) => {
    const root = `${path.resolve(tmpdir())}${path.sep}`;
    const inside = path.resolve(directory).startsWith(root) &&
        path.basename(directory).startsWith('story-contract-');
    if (!inside)
        fail('usage', `refusing to delete ${directory}: not a story-contract scratch directory`);
};
export const nodeFileSystem = () => ({
    read: (file) => unlessMissing(() => readFile(file), null),
    async write(file, bytes) {
        await mkdir(path.dirname(file), { recursive: true });
        await writeFile(file, bytes);
    },
    remove: (file) => rm(file, { force: true }),
    list: (directory) => unlessMissing(() => listFiles(directory), []),
    makeTempDir: (prefix) => mkdtemp(path.join(tmpdir(), prefix)),
    async removeTempDir(directory) {
        assertTemp(directory);
        await rm(directory, { recursive: true, force: true });
    },
});
