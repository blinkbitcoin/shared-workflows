import { plansOf } from './resolve-plans.mjs';
/**
 * Runtime mode: the same plans as compile-time mode, emitted into a scratch directory to run
 * at once. A dry run stops there and leaves the directory for inspection.
 */
export const runRuntime = async (deps, outcomes) => {
    const directory = await deps.fs.makeTempDir('story-contract-run-');
    const plans = plansOf(outcomes);
    const files = deps.emitter.emit(plans);
    await Promise.all(files.map((file) => deps.fs.write(`${directory}/${file.path}`, file.bytes)));
    return { directory, plans, files: files.length };
};
