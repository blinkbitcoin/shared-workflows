import { StoryContractError } from '../domain/errors.mjs';
import { flowName } from '../domain/flows.mjs';
import { PROPOSAL_SCHEMA, parseProposalOutput } from '../domain/proposal.mjs';
import { ABSTAIN } from '../domain/resolution.mjs';
import { checkOverrides } from './check-overrides.mjs';
export const SCENARIO_OUTPUT_TOKENS = 8_000;
const ABSTAINS = new Set(['budget', 'llm', 'invalid-proposal']);
const scenarioPrompt = ({ storyId, slug, scenario }) => [
    `# Scenario ${flowName(storyId, slug)}`,
    '',
    'No step definition resolves this scenario yet. Propose an override for it alone, with exactly this key as its scenario, and no steps.',
    '',
    '```gherkin',
    `Scenario: ${scenario.name}`,
    ...scenario.steps.map((step) => `  ${step.keyword} ${step.text}`),
    '```',
    '',
    'No screenshots are attached.',
].join('\n');
const plan = async (deps, input) => {
    const answer = await deps.proposer.propose({
        context: deps.context,
        prompt: scenarioPrompt(input),
        images: [],
        schema: PROPOSAL_SCHEMA,
        maxOutputTokens: SCENARIO_OUTPUT_TOKENS,
    });
    const key = flowName(input.storyId, input.slug);
    const { valid } = checkOverrides({
        scenarios: new Map([[key, input.scenario.hash]]),
        existing: new Set(),
        catalog: deps.catalog,
    }, parseProposalOutput(answer.output).overrides);
    const [override] = valid;
    if (override === undefined)
        return ABSTAIN;
    return {
        kind: 'resolved',
        actions: override.actions,
        requirements: override.requirements,
        by: `llm ${deps.proposer.name} (unreviewed)`,
    };
};
const attempt = async (deps, input) => {
    try {
        return await plan(deps, input);
    }
    catch (error) {
        if (error instanceof StoryContractError && ABSTAINS.has(error.code))
            return ABSTAIN;
        throw error;
    }
};
/**
 * Scenarios are resolved all at once, so requests are queued: one at a time, which keeps a
 * provider's rate limits and lets the ceiling see every request before the next.
 */
export const llmStepResolver = (deps) => {
    let queue = Promise.resolve();
    return {
        resolve: (input) => {
            const next = queue.then(() => attempt(deps, input));
            queue = next.catch(() => undefined);
            return next;
        },
    };
};
