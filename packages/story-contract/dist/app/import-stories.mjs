import { fail } from '../domain/errors.mjs';
import { LAYOUT } from '../domain/layout.mjs';
import { summarize } from '../domain/stories.mjs';
import { listLines, toText } from '../domain/text.mjs';
import { diffTree, isEmptyDiff } from '../domain/tree.mjs';
import { planImport } from './import-plan.mjs';
import { applyDiff, readOwned } from './owned-tree.mjs';
const pinnedTarget = async (deps, options) => {
    const bytes = await deps.fs.read(`${options.outputDir}/${LAYOUT.source}`);
    if (bytes === null)
        return fail('not-imported', `${options.outputDir} has no ${LAYOUT.source}: run the import first`);
    const { ref, sha } = JSON.parse(toText(bytes));
    return { ref, sha };
};
const resolvedTarget = async (deps, ref) => ({
    ref,
    sha: await deps.source.resolve(ref),
});
const pickTarget = (deps, options) => {
    if (options.ref !== null)
        return resolvedTarget(deps, options.ref);
    return options.check ? pinnedTarget(deps, options) : resolvedTarget(deps, options.defaultRef);
};
const unavailable = async (deps, options) => {
    if (!options.skipUnavailable)
        return null;
    const availability = await deps.source.availability();
    return availability.ok ? null : availability.reason;
};
const describeDrift = (diff) => listLines([
    ...diff.changed.map((file) => `differs or missing: ${file.path}`),
    ...diff.removed.map((path) => `not upstream: ${path}`),
]);
/** Where the default ref points now, when the check ran against an older pinned commit. */
const newerCommit = async (deps, options, target) => {
    if (!options.check || options.ref !== null)
        return null;
    const latest = await deps.source.resolve(options.defaultRef);
    return latest === target.sha ? null : latest;
};
export const importStories = async (deps, options) => {
    const reason = await unavailable(deps, options);
    if (reason !== null)
        return { kind: 'skipped', reason };
    const target = await pickTarget(deps, options);
    const snapshot = await deps.source.fetch(target.sha);
    const plan = planImport(deps, snapshot, {
        ref: target.ref,
        shotsLimitBytes: options.shotsLimitBytes,
    });
    const diff = diffTree(plan.files, await readOwned(deps.fs, options.outputDir));
    if (options.check && !isEmptyDiff(diff)) {
        fail('drift', `${options.outputDir} does not match ${deps.source.name}@${target.sha}:\n${describeDrift(diff)}`);
    }
    if (!options.check)
        await applyDiff(deps.fs, options.outputDir, diff);
    return {
        kind: options.check ? 'checked' : 'written',
        source: deps.source.name,
        ...target,
        summary: summarize(plan.entries),
        shots: plan.shots,
        diff,
        newer: await newerCommit(deps, options, target),
    };
};
