import { buildReport } from '../domain/report.mjs';
import { syncTree } from './sync-tree.mjs';
/** One report model, rendered by every reporter (status.json, status.md, pending-steps.md). */
export const reportStatus = async (deps, outcomes, options) => {
    const report = buildReport(outcomes, options.orphans);
    const files = deps.reporters.flatMap((reporter) => reporter.render(report));
    const names = new Set(files.map((file) => file.path));
    const diff = await syncTree(deps.fs, files, {
        directory: options.directory,
        owns: (path) => names.has(path),
        check: options.check,
        remedy: 'story-contract report',
    });
    return { report, diff };
};
