import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { anthropicApiProposer, anthropicSdkClient } from '../adapters/anthropic-api-proposer.mjs';
import { cliLlmProposer } from '../adapters/cli-llm-proposer.mjs';
import { CLI_PROVIDERS } from '../adapters/cli-llm-providers.mjs';
import { budgetedProposer } from '../app/budget.mjs';
import { cachedProposer } from '../app/cached-proposer.mjs';
import { AUTO, detectionLines, selectProvider } from '../app/select-provider.mjs';
import { fail } from '../domain/errors.mjs';
/*
 * The LLM side of the composition: whether it is on (off unless --llm or STORY_CONTRACT_LLM=1),
 * the providers in the consumer's order with the API last, the one chosen, and that one
 * behind the ceiling and the answer cache.
 */
/** The library's own directory, for the DSL reference and its TypeScript. */
export const LIBRARY_ROOT = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));
export const DEFAULTS = { top: 20, maxCostUsd: 2, maxRequests: 10 };
export const llmEnabled = (args, runtime) => args.llm || runtime.env.STORY_CONTRACT_LLM === '1';
export const assertLlm = (args, runtime) => {
    if (!llmEnabled(args, runtime))
        fail('usage', `${args.command} asks an LLM, which is off by default: pass --llm (or set STORY_CONTRACT_LLM=1)`);
};
/** Every provider: the subscription CLIs in the configured order, then the pay-per-token API. */
export const providers = (runtime, order) => {
    const options = { runner: runtime.runner, fs: runtime.fs, home: runtime.home };
    const clis = order.map((name) => {
        const spec = CLI_PROVIDERS.find((item) => item.name === name) ??
            fail('config', `contract.llmProviders: no provider "${name}"`);
        return cliLlmProposer(spec, options);
    });
    const api = anthropicApiProposer({
        fs: runtime.fs,
        hasKey: (runtime.env.ANTHROPIC_API_KEY ?? '') !== '',
        client: anthropicSdkClient,
    });
    return [...clis, api];
};
const PAY_PER_TOKEN = 'anthropic-api bills every token to ANTHROPIC_API_KEY (pay-per-token), not a subscription: --max-cost caps the run';
/** The provider `--provider` names (auto by default), the detection logged, the API loudly. */
export const chooseProvider = async (args, runtime, contract) => {
    const choice = await selectProvider(providers(runtime, contract.llmProviders), args.provider ?? AUTO);
    for (const line of detectionLines(choice))
        runtime.logger.info(line);
    if (choice.proposer.billing === 'pay-per-token')
        runtime.logger.warn(PAY_PER_TOKEN);
    return choice.proposer;
};
/** The provider behind the ceiling, and the cache in front of both, so a re-run is free. */
export const guarded = (proposer, context, spend) => {
    const { runtime, contract, args } = context;
    const ceiling = {
        maxCostUsd: args.maxCost ?? DEFAULTS.maxCostUsd,
        maxRequests: args.maxRequests ?? DEFAULTS.maxRequests,
    };
    return cachedProposer(budgetedProposer(proposer, { ceiling, spend }), {
        fs: runtime.fs,
        directory: contract.llmCache,
    });
};
