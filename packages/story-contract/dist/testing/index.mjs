import { i18nStringCatalog, openStringCatalog } from '../adapters/i18n-string-catalog.mjs';
import { emptyAppMap, jsonAppMap } from '../adapters/json-app-map.mjs';
import { libraryStepResolver } from '../adapters/library-step-resolver.mjs';
import { fail } from '../domain/errors.mjs';
import { describePending } from '../domain/resolution.mjs';
import { parseStepLine, scenarioHash } from '../domain/story.mjs';
export { emptyAppMap, i18nStringCatalog, jsonAppMap, openStringCatalog };
/** A Gherkin step line (`When I tap "Send"`) as a step. */
export const parseStep = (line) => parseStepLine(line) ?? fail('usage', `not a step line: "${line}"`);
/**
 * A tester over the definitions; the catalog defaults to one that has every text, the app map
 * to one with no screens.
 */
export const stepTester = (definitions, catalog = openStringCatalog(), appMap = emptyAppMap()) => {
    const resolver = libraryStepResolver({
        definitions: definitions.map((definition) => ({
            ...definition,
            source: definition.source || 'test',
        })),
        catalog,
        appMap,
    });
    const resolve = (lines, namespace = null) => {
        const steps = (typeof lines === 'string' ? [lines] : lines).map(parseStep);
        const scenario = { name: 'test', steps, hash: scenarioHash('test', steps) };
        // A step tested on its own: as if a step before it had shown the screen drew.
        return resolver.resolve({
            storyId: 'test-001',
            slug: 'test',
            namespace,
            scenario,
            drawn: true,
        });
    };
    return {
        resolve,
        actions: async (lines, namespace) => {
            const resolution = await resolve(lines, namespace);
            if (resolution.kind === 'resolved')
                return resolution.actions;
            const { steps } = resolution;
            return fail('pending', steps.map(describePending).join('\n'));
        },
    };
};
