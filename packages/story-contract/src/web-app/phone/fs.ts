// react-native-fs: the app's files, kept in localStorage as base64, so a file of any bytes
// comes back as it was and is as long as it says. A folder is there once it is made, and a file
// goes into one that is there, as on a phone.
import { Buffer } from 'buffer/index.js';
import { store } from './phone.ts';

const files = store('files');
const made = store('folders');

export const DocumentDirectoryPath = '/data/documents';
export const CachesDirectoryPath = '/data/caches';
export const TemporaryDirectoryPath = '/data/temp';
const FIRST = ['', '/data', DocumentDirectoryPath, CachesDirectoryPath, TemporaryDirectoryPath];

type Encoding = 'utf8' | 'base64' | 'ascii';

const WHY = {
  ENOENT: 'no such file or directory',
  ENOTDIR: 'not a directory',
  EISDIR: 'illegal operation on a directory',
};
const failure = (code: keyof typeof WHY, path: string) =>
  Object.assign(new Error(`${code}: ${WHY[code]}, open '${path}'`), { code });

/** A path without a slash behind it. */
const plain = (path: string) => path.replace(/\/+$/, '');
const parentOf = (path: string) => path.slice(0, path.lastIndexOf('/'));
const isFile = (path: string) => files.get(path) !== null;
const isFolder = (path: string) => FIRST.includes(path) || made.get(path) !== null;
const isThere = (path: string) => isFile(path) || isFolder(path);
const everything = () => [...new Set([...FIRST, ...made.keys(), ...files.keys()])];

const bytesOf = (path: string): Buffer => {
  if (isFolder(path)) throw failure('EISDIR', path);
  const kept = files.get(path);
  if (kept === null) throw failure('ENOENT', path);
  return Buffer.from(kept, 'base64');
};
const keep = (path: string, bytes: Buffer) => {
  if (isFolder(path)) throw failure('EISDIR', path);
  if (!isFolder(parentOf(path))) throw failure('ENOENT', path);
  files.set(path, bytes.toString('base64'));
};

/** The path and, for a folder, everything in it however deep. */
const under = (path: string) =>
  everything().filter((other) => other === path || other.startsWith(`${path}/`));

const found = (path: string): string => {
  if (!isThere(path)) throw failure('ENOENT', path);
  return path;
};

const statOf = (path: string) => ({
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
  exists: async (path: string) => isThere(plain(path)),
  mkdir: async (path: string) => {
    const parts = plain(path).split('/');
    const folders = parts.map((_part, at) => parts.slice(0, at + 1).join('/'));
    if (folders.some(isFile)) throw failure('ENOTDIR', path);
    for (const folder of folders) if (!isFolder(folder)) made.set(folder, '');
  },
  unlink: async (path: string) => {
    for (const gone of under(found(plain(path)))) {
      files.delete(gone);
      made.delete(gone);
    }
  },
  moveFile: async (from: string, to: string) => {
    const [source, target] = [found(plain(from)), plain(to)];
    if (!isFolder(parentOf(target))) throw failure('ENOENT', to);
    for (const path of under(source)) {
      const [kept, moved] = [files.get(path), target + path.slice(source.length)];
      if (kept === null) made.set(moved, '');
      else files.set(moved, kept);
      files.delete(path);
      made.delete(path);
    }
  },
  readFile: async (path: string, encoding: Encoding = 'utf8') => bytesOf(path).toString(encoding),
  read: async (path: string, length = 0, position = 0, encoding: Encoding = 'utf8') =>
    bytesOf(path)
      .slice(position, length > 0 ? position + length : undefined)
      .toString(encoding),
  writeFile: async (path: string, text: string, encoding: Encoding = 'utf8') =>
    keep(path, Buffer.from(text, encoding)),
  appendFile: async (path: string, text: string, encoding: Encoding = 'utf8') => {
    const before = isFile(path) ? bytesOf(path) : Buffer.alloc(0);
    keep(path, Buffer.concat([before, Buffer.from(text, encoding)]));
  },
  /** What is right in the folder, by name; what is deeper is in the folders it lists. */
  readDir: async (path: string) => {
    const folder = found(plain(path));
    if (isFile(folder)) throw failure('ENOTDIR', path);
    const inside = everything().filter((other) => other !== '' && parentOf(other) === folder);
    return inside.toSorted().map(statOf);
  },
  stat: async (path: string) => statOf(found(plain(path))),
};
