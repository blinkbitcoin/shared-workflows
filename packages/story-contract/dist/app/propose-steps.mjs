import { StoryContractError } from '../domain/errors.mjs';
import { parseProposalOutput } from '../domain/proposal.mjs';
import { batchScenarios, pendingPatterns, planBatches, } from '../domain/proposal-batches.mjs';
import { normalizeStep } from '../domain/report.mjs';
import { checkOverrides } from './check-overrides.mjs';
import { checkSteps } from './check-steps.mjs';
import { batchRequest } from './proposal-requests.mjs';
import { moduleFile, rejectedFile, writeOverrides, writeRejected, writeStepModule, } from './write-proposals.mjs';
/** Patterns per request: enough to share the context, few enough to review at once. */
export const BATCH_SIZE = 10;
export const planProposals = (outcomes, { area, top, order, declined = new Set() }) => planBatches(pendingPatterns(outcomes, area, order).filter((item) => !declined.has(item.pattern)), { top, size: BATCH_SIZE });
/** The declined patterns still pending, and those no pending step has any more. */
export const declinedPending = (outcomes, declined) => {
    const pending = new Set(pendingPatterns(outcomes, null, 'frequency').map((item) => item.pattern));
    return {
        skipped: [...declined].filter((pattern) => pending.has(pattern)).length,
        gone: [...declined].filter((pattern) => !pending.has(pattern)),
    };
};
export const requestFor = (deps, ws, batch) => batchRequest({ ...ws.requests, fs: deps.fs, withImages: deps.proposer.images }, batch);
/** The batch's pending lines, each with the namespace of the first scenario it is pending in. */
const pendingLines = (ws, batch) => {
    const patterns = new Set(batch.patterns.map((item) => item.pattern));
    const lines = new Map();
    for (const outcome of ws.outcomes)
        for (const { step } of outcome.pending)
            if (patterns.has(normalizeStep(step)) && !lines.has(step))
                lines.set(step, outcome.namespace);
    return lines;
};
const header = (deps, batch) => [
    `Proposed by story-contract propose (${deps.proposer.name}, ${deps.proposer.model}), batch ${batch.name}.`,
    'Not part of the step library until reviewed and accepted: story-contract accept <this file>.',
];
const scenarioHashes = (ws, batch) => new Map(batchScenarios(batch).map((scenario) => [scenario.key, ws.hashes.get(scenario.key) ?? '']));
const checkBatch = async ({ deps, ws }, batch, output) => {
    const proposal = parseProposalOutput(output);
    const steps = await checkSteps(deps, {
        file: moduleFile(ws.dirs, batch.name),
        header: header(deps, batch),
        sources: ws.sources,
        live: ws.live,
        pendingLines: pendingLines(ws, batch),
    }, proposal.steps);
    const overrides = checkOverrides({
        scenarios: scenarioHashes(ws, batch),
        existing: ws.existingOverrides,
        catalog: ws.catalog,
        fixtures: ws.fixtures,
    }, proposal.overrides);
    return { steps, overrides };
};
const writeBatch = async ({ deps, ws }, batch, checked) => {
    const { steps, overrides } = checked;
    const files = [
        ...(steps.module === null
            ? []
            : await writeStepModule(deps.fs, ws.dirs, {
                batch: batch.name,
                text: steps.module,
                steps: steps.valid,
            })),
        ...(await writeOverrides(deps.fs, ws.dirs.overrides, {
            valid: overrides.valid,
            render: deps.renderOverride,
        })),
        ...(await writeRejected(deps.fs, rejectedFile(ws.dirs.steps, batch.name), {
            batch: batch.name,
            rejected: steps.rejected,
        })),
        ...(await writeRejected(deps.fs, rejectedFile(ws.dirs.overrides, batch.name), {
            batch: batch.name,
            rejected: overrides.rejected,
        })),
    ];
    return {
        batch: batch.name,
        steps: steps.valid.length,
        overrides: overrides.valid.length,
        rejected: steps.rejected.length + overrides.rejected.length,
        files,
    };
};
/** A batch whose answer is unusable as a whole: the reason, kept as its rejected file. */
const failedBatch = async ({ deps, ws }, batch, error) => {
    const rejected = [{ proposal: `batch ${batch.name}`, reason: error.message }];
    const files = await writeRejected(deps.fs, rejectedFile(ws.dirs.steps, batch.name), {
        batch: batch.name,
        rejected,
    });
    return { batch: batch.name, steps: 0, overrides: 0, rejected: 1, files };
};
const proposeBatch = async (run, batch) => {
    const { deps, ws } = run;
    const request = await requestFor(deps, ws, batch);
    const answer = await deps.proposer.propose(request);
    try {
        return await writeBatch(run, batch, await checkBatch(run, batch, answer.output));
    }
    catch (error) {
        if (!(error instanceof StoryContractError) || error.code !== 'invalid-proposal')
            throw error;
        return failedBatch(run, batch, error);
    }
};
/** A ceiling, or a provider that fails (out of quota, say): the batches after it would too. */
const STOPS = new Set(['budget', 'llm']);
/** Every batch in order; a ceiling or a failing provider stops the run, and what was done so far stays written. */
export const runProposals = async (deps, ws, batches) => {
    const done = [];
    for (const batch of batches) {
        try {
            done.push(await proposeBatch({ deps, ws }, batch));
        }
        catch (error) {
            if (!(error instanceof StoryContractError) || !STOPS.has(error.code))
                throw error;
            return {
                batches: done,
                stopped: `${error.message}; ${batches.length - done.length} batches left`,
            };
        }
    }
    return { batches: done, stopped: null };
};
