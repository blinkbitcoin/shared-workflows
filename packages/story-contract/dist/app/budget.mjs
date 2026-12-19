import { fail } from '../domain/errors.mjs';
import { costOf, NO_USAGE } from '../domain/llm.mjs';
export const newSpend = () => ({ requests: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 });
export const dollars = (value) => `$${value.toFixed(2)}`;
/** The most the request could cost: its input as counted, and all the output it may write. */
export const worstCost = async (proposer, request) => costOf(proposer.model, {
    ...NO_USAGE,
    inputTokens: await proposer.countTokens(request),
    outputTokens: request.maxOutputTokens,
});
const checkCost = async (proposer, request, budget) => {
    const worst = await worstCost(proposer, request);
    const { spend, ceiling } = budget;
    if (spend.costUsd + worst > ceiling.maxCostUsd)
        fail('budget', `the next request could cost up to ${dollars(worst)}, past the --max-cost of ${dollars(ceiling.maxCostUsd)} (${dollars(spend.costUsd)} spent)`);
    return worst;
};
const checkRequests = ({ spend, ceiling }) => {
    if (spend.requests >= ceiling.maxRequests)
        fail('budget', `${spend.requests} requests made, the --max-requests ceiling`);
};
const record = (billing, answer, charge) => {
    const usage = answer.usage ?? NO_USAGE;
    const { spend } = charge;
    spend.requests += 1;
    spend.inputTokens += usage.inputTokens + usage.cacheWriteTokens + usage.cacheReadTokens;
    spend.outputTokens += usage.outputTokens;
    if (billing === 'pay-per-token')
        spend.costUsd += answer.usage === null ? charge.worst : costOf(answer.model, usage);
};
/** The proposer, stopped by the ceiling before a request would break it; `spend` adds up. */
export const budgetedProposer = (proposer, budget) => ({
    name: proposer.name,
    billing: proposer.billing,
    images: proposer.images,
    model: proposer.model,
    available: () => proposer.available(),
    countTokens: (request) => proposer.countTokens(request),
    propose: async (request) => {
        checkRequests(budget);
        const worst = proposer.billing === 'pay-per-token' ? await checkCost(proposer, request, budget) : 0;
        const answer = await proposer.propose(request);
        record(proposer.billing, answer, { spend: budget.spend, worst });
        return answer;
    },
});
