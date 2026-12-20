import { CLASSIFY_SCHEMA, checkClassifications, parseClassifyOutput, renderOverlay, } from '../domain/classification.mjs';
import { StoryContractError } from '../domain/errors.mjs';
import { renderJson } from '../domain/manifest.mjs';
import { directoryOf } from '../domain/paths.mjs';
import { toBytes, toText } from '../domain/text.mjs';
import { cacheKey } from './cached-proposer.mjs';
import { proposedDir, rejectedFile, writeRejected } from './write-proposals.mjs';
const RULES = `You classify the scenarios of a mobile app's user stories by the namespaces each one runs in: the kinds of account the app must be in when the scenario starts, so a test can set each one up first. The scenario is verified separately in every namespace you list, as its own test. You are given the namespaces with what each means, then the stories; answer for every scenario listed, by its key, with the list of its namespaces.

- Decide from the story's own words: its Feature line (the persona), its description, the scenario's Given steps and what the scenario does. Quote or name what decides it in why, in one sentence.
- A scenario that starts before an account exists on the device (the first launch, onboarding, creating, restoring or logging in to an account) runs in the namespace for no account, whatever kind it goes on to create.
- List several namespaces only when the behaviour is the same in each of them and nothing in the story ties it to one: each is then tested on its own. A story that names, or only makes sense for, one kind gets that one alone.
- Answer an empty list when the story does not say and you cannot tell from it: a wrong namespace is worse than none. Never invent a namespace.

Answer with JSON only, in the schema given.`;
/** The shared context: the rules and the namespaces with what they mean. */
export const classifyContext = (config) => [
    RULES,
    '## Namespaces',
    [...config.values].map(([name, meaning]) => `- ${name}: ${meaning}`).join('\n'),
].join('\n\n');
const scenarioLine = (item) => `- ${item.key} (story ${item.key.slice(0, item.key.indexOf('--'))}): "${item.scenario}"`;
const storyIds = (batch) => [
    ...new Set(batch.scenarios.map((item) => item.key.slice(0, item.key.indexOf('--')))),
];
const storyBlock = async (deps, ws, id) => {
    const file = ws.features.get(id);
    const bytes = file === undefined ? null : await deps.fs.read(`${ws.outputDir}/${file}`);
    return `### ${id}\n\n\`\`\`gherkin\n${bytes === null ? '' : toText(bytes).trimEnd()}\n\`\`\``;
};
/** One batch as a request: its scenarios by key, then the stories they come from. */
export const classifyRequest = async (deps, ws, batch) => {
    const stories = await Promise.all(storyIds(batch).map((id) => storyBlock(deps, ws, id)));
    return {
        context: classifyContext(ws.config),
        prompt: [
            `# Batch ${batch.name}`,
            `## Scenarios to classify\n\n${batch.scenarios.map(scenarioLine).join('\n')}`,
            `## The stories they come from\n\n${stories.join('\n\n')}`,
        ].join('\n\n'),
        images: [],
        schema: CLASSIFY_SCHEMA,
        maxOutputTokens: 16_000,
    };
};
/** Where a batch's proposed overlay entries go: `proposed/` beside the overlay. */
export const proposedOverlayFile = (config, batch) => `${proposedDir(directoryOf(config.overrides))}/${batch}.json`;
const COMMENT = 'Proposed by story-contract propose --mode classify: review each entry against its story (edit or delete it), then story-contract accept <this file>.';
const writeBatch = async (deps, ws, { batch, answers }) => {
    const { valid, rejected } = checkClassifications(ws.config, batch, answers);
    const file = proposedOverlayFile(ws.config, batch.name);
    if (valid.size > 0)
        await deps.fs.write(file, toBytes(renderJson(renderOverlay(COMMENT, valid))));
    const report = rejectedFile(directoryOf(ws.config.overrides), batch.name);
    const files = [
        ...(valid.size > 0 ? [file] : []),
        ...(await writeRejected(deps.fs, report, { batch: batch.name, rejected })),
    ];
    return { batch: batch.name, valid: valid.size, rejected: rejected.length, files };
};
const OUT_OF_SHAPE = {
    scenario: '(the whole answer)',
    namespaces: [],
    why: '',
};
const classifyBatch = async (deps, ws, batch) => {
    const answer = await deps.proposer.propose(await classifyRequest(deps, ws, batch));
    return writeBatch(deps, ws, {
        batch,
        answers: parseClassifyOutput(answer.output) ?? [OUT_OF_SHAPE],
    });
};
const STOPS = new Set(['budget', 'llm']);
/** Every batch in order; a ceiling or a failing provider stops the run, keeping what is written. */
export const runClassification = async (deps, ws, batches) => {
    const done = [];
    for (const batch of batches) {
        try {
            done.push(await classifyBatch(deps, ws, batch));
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
/** A dry run's plan: per batch, its scenarios, its input tokens and whether it is cached. */
export const estimateClassification = async (deps, ws, batches) => {
    const estimates = [];
    for (const batch of batches) {
        const request = await classifyRequest(deps, ws, batch);
        estimates.push({
            batch: batch.name,
            scenarios: batch.scenarios.length,
            inputTokens: await deps.proposer.countTokens(request),
            cached: (await deps.fs.read(`${ws.cacheDir}/${cacheKey(deps.proposer, request)}.json`)) !== null,
        });
    }
    return estimates;
};
