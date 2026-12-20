import { featureProblems, treeProblems } from '../domain/consistency.mjs';
import { fail, StoryContractError } from '../domain/errors.mjs';
import { LAYOUT } from '../domain/layout.mjs';
import { parseManifest } from '../domain/manifest.mjs';
import { listLines, toText } from '../domain/text.mjs';
import { readOwned } from './owned-tree.mjs';
/** A feature's problems; a file that does not parse is one, a missing one treeProblems reports. */
const checkFeature = (deps, owned, entry) => {
    const bytes = owned.get(entry.file);
    if (bytes === undefined)
        return [];
    try {
        return featureProblems(entry, deps.features.parse(entry.file, toText(bytes)));
    }
    catch (error) {
        if (error instanceof StoryContractError)
            return [error.message];
        throw error;
    }
};
/**
 * Checks the imported tree against its own index.json, with no network: every feature parses
 * and carries the tags and scenarios the index lists, nothing is missing or stray, and every
 * copied shot the index names is there. It cannot tell whether upstream has moved on; the
 * import's --check does that.
 */
export const verifyStories = async (deps, outputDir) => {
    const owned = await readOwned(deps.fs, outputDir);
    const index = owned.get(LAYOUT.index) ??
        fail('not-imported', `${outputDir} has no ${LAYOUT.index}: run the import first`);
    const entries = parseManifest(toText(index));
    const problems = [
        ...treeProblems(entries, new Set(owned.keys())),
        ...entries.flatMap((entry) => checkFeature(deps, owned, entry)),
    ];
    if (problems.length > 0)
        fail('inconsistent', `${outputDir} is not consistent with its index.json:\n${listLines(problems)}`);
    return {
        stories: entries.length,
        scenarios: entries.reduce((total, entry) => total + entry.scenarios.length, 0),
        files: owned.size,
    };
};
