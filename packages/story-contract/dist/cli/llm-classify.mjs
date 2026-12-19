import { newSpend } from '../app/budget.mjs';
import { estimateClassification, runClassification, } from '../app/classify-namespaces.mjs';
import { factsOf } from '../app/resolve-plans.mjs';
import { CLASSIFY_BATCH_SIZE, planClassifyBatches } from '../domain/classification.mjs';
import { fail } from '../domain/errors.mjs';
import { flowName } from '../domain/flows.mjs';
import { UNCLASSIFIED } from '../domain/namespaces.mjs';
import { chooseProvider, guarded } from './llm.mjs';
import { reportSpend } from './llm-report.mjs';
/*
 * `propose --mode classify`: the scenarios nothing classifies, and those whose reviewed
 * overlay entry went stale, sent in batches to the LLM, its checked answers (a set of
 * namespaces each) written as proposed overlay files for review (namespaces.md).
 */
const tokens = (count) => count.toLocaleString('en-US');
export const reportEstimates = (estimates, logger) => {
    logger.info(`dry run: ${estimates.length} batches, nothing sent`);
    for (const item of estimates)
        logger.info(`  ${item.batch}: ${item.scenarios} scenarios, ~${tokens(item.inputTokens)} input tokens${item.cached ? ' (cached: free)' : ''}`);
};
export const reportClassification = (result, logger) => {
    for (const batch of result.batches)
        logger.info(`${batch.batch}: ${batch.valid} classified, ${batch.rejected} left out${batch.files.map((file) => `\n  ${file}`).join('')}`);
    if (result.stopped !== null)
        logger.warn(`stopped: ${result.stopped}`);
    const valid = result.batches.reduce((total, batch) => total + batch.valid, 0);
    logger.info(`${valid} namespaces to review; nothing was applied. Accept a reviewed file with: story-contract accept <file>`);
};
/** Whether a variant's scenario is for the classifier: unclassified, or its entry stale. */
const toClassify = (outcome) => outcome.namespace === UNCLASSIFIED || outcome.stale?.kind === 'classification';
/** The scenarios of the run to classify, as the classifier reads them. */
const unclassified = (prepared) => {
    const left = new Set(prepared.outcomes.filter(toClassify).map((outcome) => flowName(outcome.storyId, outcome.slug)));
    return prepared.stories
        .flatMap((story) => story.scenarios.map((scenario) => factsOf(story, scenario)))
        .filter((facts) => left.has(facts.key));
};
export const classifyCommand = async (args, runtime, prepared) => {
    const { contract } = prepared;
    const config = contract.namespaces ??
        fail('config', `${args.config} has no contract.namespaces to classify into`);
    const batches = planClassifyBatches(unclassified(prepared), {
        top: args.top ?? Number.POSITIVE_INFINITY,
        size: CLASSIFY_BATCH_SIZE,
    });
    if (batches.length === 0) {
        runtime.logger.info('every scenario is classified: nothing to propose');
        return;
    }
    const provider = await chooseProvider(args, runtime, contract);
    const spend = newSpend();
    const deps = { fs: runtime.fs, proposer: guarded(provider, { runtime, contract, args }, spend) };
    const ws = {
        config,
        outputDir: prepared.outputDir,
        features: new Map(prepared.stories.map((story) => [story.entry.id, story.entry.file])),
    };
    if (args.dryRun) {
        reportEstimates(await estimateClassification(deps, { ...ws, cacheDir: contract.llmCache }, batches), runtime.logger);
        return;
    }
    reportClassification(await runClassification(deps, ws, batches), runtime.logger);
    reportSpend(spend, provider, runtime.logger);
};
