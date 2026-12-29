// react-native-fs on the virtual phone: the app's files, kept in this phone's own folder on
// the computer, so they outlive an app restart and go when the app's data is cleared.
import fs from 'node:fs';
import { APP_FOLDERS, diskPath, phone, strict, whileAlive } from './phone';
const io = fs.promises;
/** The library takes a file's address for its path (normalizeFilePath in its FS.common.js). */
const pathOf = (given) => given.replace(/^file:\/\//, '');
const failure = (code, message) => Object.assign(new Error(message), { code });
/**
 * What a call does to a file, with a failure told in the app's own names: where this computer
 * keeps the phone's files is not the app's to see.
 */
const at = async (given, act) => {
    const path = pathOf(given);
    try {
        return await act(diskPath(path));
    }
    catch (error) {
        const { code, message } = error;
        throw failure(code, code === 'ENOENT'
            ? `ENOENT: no such file or directory, open '${path}'`
            : message.replaceAll(diskPath(''), ''));
    }
};
export const fileSystem = strict('react-native-fs', whileAlive({
    DocumentDirectoryPath: APP_FOLDERS.documents,
    CachesDirectoryPath: APP_FOLDERS.caches,
    TemporaryDirectoryPath: APP_FOLDERS.temporary,
    exists: async (path) => fs.existsSync(diskPath(pathOf(path))),
    mkdir: (path) => at(path, async (onDisk) => void (await io.mkdir(onDisk, { recursive: true }))),
    unlink: (path) => at(path, (onDisk) => io.rm(onDisk, { recursive: true })),
    moveFile: (from, to) => at(from, async (onDisk) => {
        const target = diskPath(pathOf(to));
        // An iPhone writes over nothing (NSFileManager's moveItemAtPath); Android does.
        if (phone().platform === 'ios' && fs.existsSync(target))
            throw failure('ENSCocoaErrorDomain516', `“${pathOf(from)}” couldn’t be moved because an item with the same name already exists.`);
        await io.rename(onDisk, target);
    }),
    readFile: (path, encoding = 'utf8') => at(path, (onDisk) => io.readFile(onDisk, encoding)),
    read: (path, length = 0, position = 0, encoding = 'utf8') => at(path, async (onDisk) => {
        const all = await io.readFile(onDisk);
        const end = length > 0 ? position + length : undefined;
        return all.subarray(position, end).toString(encoding);
    }),
    // No folder is made on the way: neither phone does, and an app that counts on it fails there.
    writeFile: (path, contents, encoding = 'utf8') => at(path, (onDisk) => io.writeFile(onDisk, contents, encoding)),
    readDir: (path) => at(path, async (onDisk) => (await io.readdir(onDisk, { withFileTypes: true })).map((entry) => {
        const full = `${pathOf(path)}/${entry.name}`;
        const stat = fs.statSync(diskPath(full));
        return {
            name: entry.name,
            path: full,
            size: stat.size,
            mtime: stat.mtime,
            isFile: () => entry.isFile(),
            isDirectory: () => entry.isDirectory(),
        };
    })),
    stat: (path) => at(path, async (onDisk) => {
        const stat = await io.stat(onDisk);
        return {
            path,
            size: stat.size,
            mtime: stat.mtime,
            ctime: stat.ctime,
            isFile: () => stat.isFile(),
            isDirectory: () => stat.isDirectory(),
        };
    }),
}));
/** The library as a module: its default export, and the folders by name. */
export const fileSystemModule = strict('react-native-fs', {
    __esModule: true,
    default: fileSystem,
    DocumentDirectoryPath: APP_FOLDERS.documents,
    CachesDirectoryPath: APP_FOLDERS.caches,
    TemporaryDirectoryPath: APP_FOLDERS.temporary,
});
