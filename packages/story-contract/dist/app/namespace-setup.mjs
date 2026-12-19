import { classify, NO_NAMESPACE, overlayOrphans, parseNamespaceOverlay, } from '../domain/classify.mjs';
import { fail } from '../domain/errors.mjs';
import { flowName } from '../domain/flows.mjs';
import { toText } from '../domain/text.mjs';
/*
 * A consumer's namespaces, ready to classify: the reviewed overlay read, its entries for a
 * scenario that is gone listed for review, and the app map's path conditions checked against
 * the namespaces the config declares.
 */
const parseJson = (file, text) => {
    try {
        return JSON.parse(text);
    }
    catch (error) {
        return fail('config', `${file}: ${error.message}`);
    }
};
/** The overlay file, or an empty overlay when there is none yet. */
export const readOverlay = async (fs, config) => {
    const bytes = await fs.read(config.overrides);
    const raw = bytes === null ? null : parseJson(config.overrides, toText(bytes));
    return parseNamespaceOverlay(config, config.overrides, raw);
};
export const scenarioKeys = (stories) => new Set(stories.flatMap(({ entry, scenarios }) => scenarios.map((scenario) => flowName(entry.id, scenario.slug))));
/** Fails on a map path that holds for a namespace the config does not declare (a typo). */
const assertMapNamespaces = (appMap, config) => {
    const unknown = appMap.namespaces().filter((name) => !config.values.has(name));
    if (unknown.length > 0)
        fail('config', `the app map names namespaces the config does not: ${unknown.join(', ')}`);
};
export const namespaceClassifier = async ({ fs, config, appMap }, stories) => {
    if (config === null)
        return { classify: () => NO_NAMESPACE, orphans: [] };
    assertMapNamespaces(appMap, config);
    const overlay = await readOverlay(fs, config);
    return {
        classify: classify(config, overlay),
        orphans: overlayOrphans(overlay, scenarioKeys(stories)),
    };
};
