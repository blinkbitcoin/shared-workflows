import { fail } from '../domain/errors.mjs';
import { listLines } from '../domain/text.mjs';
import { diffTree, isEmptyDiff } from '../domain/tree.mjs';
import { applyDiff, readOwned } from './owned-tree.mjs';
const describeDrift = (diff) => listLines([
    ...diff.changed.map((file) => `differs or missing: ${file.path}`),
    ...diff.removed.map((path) => `stale: ${path}`),
]);
/**
 * Makes the owned files of a directory exactly the planned ones: writes what differs and
 * deletes what is no longer planned, or under `check` fails listing the differences.
 */
export const syncTree = async (fs, planned, options) => {
    const owned = await readOwned(fs, options.directory, options.owns);
    const diff = diffTree(planned, owned);
    if (options.check && !isEmptyDiff(diff))
        fail('drift', `${options.directory} is out of date; run ${options.remedy}:\n${describeDrift(diff)}`);
    if (!options.check)
        await applyDiff(fs, options.directory, diff);
    return diff;
};
