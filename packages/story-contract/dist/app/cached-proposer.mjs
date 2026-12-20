import { contentHash } from '../domain/hash.mjs';
import { renderJson } from '../domain/manifest.mjs';
import { toBytes, toText } from '../domain/text.mjs';
/** The cache key of a request to a provider and model. */
export const cacheKey = (proposer, request) => contentHash(JSON.stringify({ provider: proposer.name, model: proposer.model, request })).replace('sha256:', '');
export const cachedProposer = (proposer, options) => ({
    name: proposer.name,
    billing: proposer.billing,
    images: proposer.images,
    model: proposer.model,
    available: () => proposer.available(),
    countTokens: (request) => proposer.countTokens(request),
    propose: async (request) => {
        const file = `${options.directory}/${cacheKey(proposer, request)}.json`;
        const cached = await options.fs.read(file);
        if (cached !== null)
            return JSON.parse(toText(cached));
        const answer = await proposer.propose(request);
        await options.fs.write(file, toBytes(renderJson(answer)));
        return answer;
    },
});
