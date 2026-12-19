import { PROPOSAL_SCHEMA } from '../domain/proposal.mjs';
import { batchScenarios } from '../domain/proposal-batches.mjs';
import { toText } from '../domain/text.mjs';
import { batchImages, renderBatchPrompt } from './proposal-prompt.mjs';
/** One batch as a request: its stories read from the imported tree, screenshots if taken. */
/** The most screenshots one batch sends, and the most a model may write back. */
export const MAX_IMAGES = 6;
export const MAX_OUTPUT_TOKENS = 32_000;
const isLocal = (shot) => !shot.includes('://');
const readStory = async (setup, entry) => {
    const bytes = await setup.fs.read(`${setup.outputDir}/${entry.file}`);
    const present = await Promise.all(entry.shots
        .filter(isLocal)
        .map(async (shot) => (await setup.fs.read(`${setup.outputDir}/${shot}`)) === null ? [] : [shot]));
    return {
        id: entry.id,
        feature: bytes === null ? '' : toText(bytes),
        shots: present.flat(),
    };
};
export const batchRequest = async (setup, batch) => {
    const ids = [...new Set(batchScenarios(batch).map((scenario) => scenario.storyId))];
    const entries = ids.flatMap((id) => setup.entries.get(id) ?? []);
    const stories = await Promise.all(entries.map((entry) => readStory(setup, entry)));
    const images = setup.withImages ? batchImages(stories, setup.outputDir, MAX_IMAGES) : [];
    return {
        context: setup.context,
        prompt: renderBatchPrompt({ batch, stories, images, withImages: setup.withImages }),
        images,
        schema: PROPOSAL_SCHEMA,
        maxOutputTokens: MAX_OUTPUT_TOKENS,
    };
};
