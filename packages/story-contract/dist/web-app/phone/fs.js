// react-native-fs: the app's files, kept in localStorage as base64, so a file of any bytes
// comes back as it was and is as long as it says. A folder is there once it is made, and a file
// goes into one that is there, as on a phone.
import { Buffer } from 'buffer/index.js';
import { store } from './phone.js';
const files = store('files');
const made = store('folders');
export const DocumentDirectoryPath = '/data/documents';
export const CachesDirectoryPath = '/data/caches';
export const TemporaryDirectoryPath = '/data/temp';
const FIRST = ['', '/data', DocumentDirectoryPath, CachesDirectoryPath, TemporaryDirectoryPath];
const WHY = {
    ENOENT: 'no such file or directory',
    ENOTDIR: 'not a directory',
    EISDIR: 'illegal operation on a directory',
};
const failure = (code, path) => Object.assign(new Error(`${code}: ${WHY[code]}, open '${path}'`), { code });
/** A path without a slash behind it. */
const plain = (path) => path.replace(/\/+$/, '');
const parentOf = (path) => path.slice(0, path.lastIndexOf('/'));
const isFile = (path) => files.get(path) !== null;
const isFolder = (path) => FIRST.includes(path) || made.get(path) !== null;
const isThere = (path) => isFile(path) || isFolder(path);
const everything = () => [...new Set([...FIRST, ...made.keys(), ...files.keys()])];
const bytesOf = (path) => {
    if (isFolder(path))
        throw failure('EISDIR', path);
    const kept = files.get(path);
    if (kept === null)
        throw failure('ENOENT', path);
    return Buffer.from(kept, 'base64');
};
const keep = (path, bytes) => {
    if (isFolder(path))
        throw failure('EISDIR', path);
    if (!isFolder(parentOf(path)))
        throw failure('ENOENT', path);
    files.set(path, bytes.toString('base64'));
};
/** The path and, for a folder, everything in it however deep. */
const under = (path) => everything().filter((other) => other === path || other.startsWith(`${path}/`));
const found = (path) => {
    if (!isThere(path))
        throw failure('ENOENT', path);
    return path;
};
const statOf = (path) => ({
    path,
    name: path.slice(path.lastIndexOf('/') + 1),
    size: isFile(path) ? bytesOf(path).length : 0,
    mtime: new Date(),
    ctime: new Date(),
    isFile: () => isFile(path),
    isDirectory: () => isFolder(path),
});
export default {
    DocumentDirectoryPath,
    CachesDirectoryPath,
    TemporaryDirectoryPath,
    exists: async (path) => isThere(plain(path)),
    mkdir: async (path) => {
        const parts = plain(path).split('/');
        const folders = parts.map((_part, at) => parts.slice(0, at + 1).join('/'));
        if (folders.some(isFile))
            throw failure('ENOTDIR', path);
        for (const folder of folders)
            if (!isFolder(folder))
                made.set(folder, '');
    },
    unlink: async (path) => {
        for (const gone of under(found(plain(path)))) {
            files.delete(gone);
            made.delete(gone);
        }
    },
    moveFile: async (from, to) => {
        const [source, target] = [found(plain(from)), plain(to)];
        if (!isFolder(parentOf(target)))
            throw failure('ENOENT', to);
        for (const path of under(source)) {
            const [kept, moved] = [files.get(path), target + path.slice(source.length)];
            if (kept === null)
                made.set(moved, '');
            else
                files.set(moved, kept);
            files.delete(path);
            made.delete(path);
        }
    },
    readFile: async (path, encoding = 'utf8') => bytesOf(path).toString(encoding),
    read: async (path, length = 0, position = 0, encoding = 'utf8') => bytesOf(path)
        .slice(position, length > 0 ? position + length : undefined)
        .toString(encoding),
    writeFile: async (path, text, encoding = 'utf8') => keep(path, Buffer.from(text, encoding)),
    appendFile: async (path, text, encoding = 'utf8') => {
        const before = isFile(path) ? bytesOf(path) : Buffer.alloc(0);
        keep(path, Buffer.concat([before, Buffer.from(text, encoding)]));
    },
    /** What is right in the folder, by name; what is deeper is in the folders it lists. */
    readDir: async (path) => {
        const folder = found(plain(path));
        if (isFile(folder))
            throw failure('ENOTDIR', path);
        const inside = everything().filter((other) => other !== '' && parentOf(other) === folder);
        return inside.toSorted().map(statOf);
    },
    stat: async (path) => statOf(found(plain(path))),
};
