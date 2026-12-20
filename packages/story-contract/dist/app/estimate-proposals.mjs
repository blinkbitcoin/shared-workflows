import { costOf, NO_USAGE } from '../domain/llm.mjs';
import { worstCost } from './budget.mjs';
import { cacheKey } from './cached-proposer.mjs';
import { requestFor } from './propose-steps.mjs';
/*
 * A dry run's plan: per batch, what would be sent (patterns, steps, screenshots), its input
 * tokens (counted by a provider that can count, estimated otherwise), whether the answer is
 * cached already, and, for a pay-per-token provider, what it should cost and could at most.
 */
/** A guess at the output a pattern takes, thinking included; for the estimate alone. */
export const OUTPUT_TOKENS_PER_PATTERN = 1_500;
const costs = async (deps, tokens, request) => {
    if (deps.proposer.billing !== 'pay-per-token')
        return { costUsd: null, worstCostUsd: null };
    return {
        costUsd: costOf(deps.proposer.model, {
            ...NO_USAGE,
            inputTokens: tokens.input,
            outputTokens: tokens.output,
        }),
        worstCostUsd: await worstCost(deps.proposer, request),
    };
};
const estimate = async (deps, ws, batch) => {
    const request = await requestFor(deps, ws, batch);
    const cached = (await deps.fs.read(`${ws.cacheDir}/${cacheKey(deps.proposer, request)}.json`)) !== null;
    const input = await deps.proposer.countTokens(request);
    const output = batch.patterns.length * OUTPUT_TOKENS_PER_PATTERN;
    return {
        batch: batch.name,
        patterns: batch.patterns.length,
        steps: batch.patterns.reduce((sum, item) => sum + item.count, 0),
        images: request.images.length,
        inputTokens: input,
        outputTokens: output,
        cached,
        ...(await costs(deps, { input, output }, request)),
    };
};
export const estimateProposals = async (deps, ws, batches) => {
    const estimates = [];
    for (const batch of batches)
        estimates.push(await estimate(deps, ws, batch));
    return estimates;
};
