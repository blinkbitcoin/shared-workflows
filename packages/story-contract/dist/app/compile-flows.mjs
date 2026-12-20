import { fail } from '../domain/errors.mjs';
import { inScope, variantName } from '../domain/flows.mjs';
import { buildReport } from '../domain/report.mjs';
import { listLines } from '../domain/text.mjs';
import { plansOf } from './resolve-plans.mjs';
import { syncTree } from './sync-tree.mjs';
const assertNothingPending = (outcomes) => {
    const pending = outcomes.filter((outcome) => outcome.status.kind === 'pending');
    if (pending.length > 0)
        fail('pending', `${pending.length} scenario variants are pending (--strict):\n${listLines(pending.map((outcome) => `${variantName(outcome)} "${outcome.scenario}": ${outcome.status.reason}`))}`);
};
/**
 * Compile-time mode: the plans as flow files (one per variant), committed and reviewed.
 * Writes what changed and deletes flows no variant compiles to any more, only inside the
 * flows directory and scope. A variant that needs review has no flow, and does not fail it.
 */
export const compileFlows = async (deps, outcomes, options) => {
    if (options.strict)
        assertNothingPending(outcomes);
    const diff = await syncTree(deps.fs, deps.emitter.emit(plansOf(outcomes)), {
        directory: options.directory,
        owns: (path) => deps.emitter.owns(path) && inScope(options.scope, path),
        check: options.check,
        remedy: 'story-contract compile',
    });
    return {
        kind: options.check ? 'checked' : 'written',
        diff,
        report: buildReport(outcomes, options.orphans),
    };
};
