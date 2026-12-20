import { fail } from '../domain/errors.mjs';
import { renderJson } from '../domain/manifest.mjs';
import { baseName, directoryOf } from '../domain/paths.mjs';
import { relocateImports } from '../domain/proposal-module.mjs';
import { toBytes, toText } from '../domain/text.mjs';
import { proposedDir, testFileOf } from './write-proposals.mjs';
const isTest = (file) => file.endsWith('.test.mts');
const movesFor = (dirs, file) => {
    const here = directoryOf(file);
    const name = baseName(file);
    if (here === proposedDir(dirs.steps) && name.endsWith('.mts') && !isTest(name))
        return [file, testFileOf(file)].map((from) => ({
            from,
            to: `${dirs.steps}/${baseName(from)}`,
            relocate: true,
        }));
    if (here === proposedDir(dirs.overrides) && name.endsWith('.yaml'))
        return [{ from: file, to: `${dirs.overrides}/${name}`, relocate: false }];
    return fail('usage', `${file} is not a proposal: accept takes a step module in ${proposedDir(dirs.steps)} or an override in ${proposedDir(dirs.overrides)}`);
};
const read = async (fs, move) => {
    if ((await fs.read(move.to)) !== null)
        fail('usage', `${move.to} exists already; nothing moved`);
    return (await fs.read(move.from)) ?? fail('usage', `${move.from} does not exist; nothing moved`);
};
const contentAt = (move, bytes, moved) => move.relocate
    ? toBytes(relocateImports(toText(bytes), {
        from: directoryOf(move.from),
        to: directoryOf(move.to),
        moved,
    }))
    : bytes;
const scenariosIn = (file, bytes) => {
    if (bytes === null)
        return {};
    try {
        return JSON.parse(toText(bytes)).scenarios ?? {};
    }
    catch (error) {
        return fail('usage', `${file}: ${error.message}; nothing accepted`);
    }
};
const hashOf = (entry) => entry?.hash;
/**
 * Merges a proposed overlay file into the overlay. An entry replaces one reviewed against
 * another version of the scenario (a stale one); one the overlay has for the same version
 * fails, changing nothing.
 */
const acceptClassification = async (fs, overlay, file) => {
    const proposed = scenariosIn(file, await fs.read(file));
    const live = await fs.read(overlay);
    const existing = scenariosIn(overlay, live);
    const twice = Object.keys(proposed).filter((key) => key in existing && hashOf(existing[key]) === hashOf(proposed[key]));
    if (twice.length > 0)
        fail('usage', `${overlay} has ${twice.join(', ')} already; nothing accepted`);
    const comment = live === null ? OVERLAY_COMMENT : JSON.parse(toText(live)).$comment;
    const scenarios = Object.fromEntries(Object.entries({ ...existing, ...proposed }).toSorted(([a], [b]) => (a < b ? -1 : 1)));
    await fs.write(overlay, toBytes(renderJson({ $comment: comment, scenarios })));
    await fs.remove(file);
    return [overlay];
};
const OVERLAY_COMMENT = 'Reviewed namespaces for scenarios the rules do not classify, each pinned to the scenario hash.';
const isClassification = (dirs, file) => dirs.namespaces !== null &&
    directoryOf(file) === proposedDir(directoryOf(dirs.namespaces)) &&
    file.endsWith('.json');
/** Moves the proposal (and a step module's test), or merges an overlay file; answers where. */
export const acceptProposal = async (fs, dirs, file) => {
    if (isClassification(dirs, file))
        return acceptClassification(fs, dirs.namespaces, file);
    const moves = movesFor(dirs, file);
    const contents = await Promise.all(moves.map((move) => read(fs, move)));
    const moved = new Map(moves.map((move) => [move.from, move.to]));
    for (const [index, move] of moves.entries()) {
        await fs.write(move.to, contentAt(move, contents[index], moved));
        await fs.remove(move.from);
    }
    return moves.map((move) => move.to);
};
