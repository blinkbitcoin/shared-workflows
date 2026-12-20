import { isImportOwned } from '../domain/layout.mjs';
/** The files under the directory an operation owns (by default, the import's), with their bytes. */
export const readOwned = async (fs, directory, owns = isImportOwned) => {
    const paths = (await fs.list(directory)).filter(owns);
    const files = await Promise.all(paths.map(async (path) => [path, (await fs.read(`${directory}/${path}`)) ?? new Uint8Array()]));
    return new Map(files);
};
export const applyDiff = async (fs, directory, diff) => {
    await Promise.all(diff.changed.map((file) => fs.write(`${directory}/${file.path}`, file.bytes)));
    await Promise.all(diff.removed.map((path) => fs.remove(`${directory}/${path}`)));
};
