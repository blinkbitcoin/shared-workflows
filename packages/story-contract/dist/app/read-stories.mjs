import { fail } from '../domain/errors.mjs';
import { scenarioSlugs } from '../domain/flows.mjs';
import { LAYOUT } from '../domain/layout.mjs';
import { parseManifest } from '../domain/manifest.mjs';
import { toText } from '../domain/text.mjs';
const readStory = async (deps, directory, entry) => {
    const bytes = (await deps.fs.read(`${directory}/${entry.file}`)) ??
        fail('not-imported', `${directory}/${entry.file} is missing: run verify, then the import`);
    const { name, tags, scenarios } = deps.features.parse(entry.file, toText(bytes));
    const slugs = scenarioSlugs(entry.id, scenarios.map((scenario) => scenario.name));
    return {
        entry,
        feature: name,
        tags,
        scenarios: scenarios.map((scenario, index) => ({ ...scenario, slug: slugs[index] })),
    };
};
/** Every imported story, in index.json's order, read from the directory the import wrote. */
export const readStories = async (deps, directory) => {
    const index = (await deps.fs.read(`${directory}/${LAYOUT.index}`)) ??
        fail('not-imported', `${directory} has no ${LAYOUT.index}: run the import first`);
    const entries = parseManifest(toText(index));
    return Promise.all(entries.map((entry) => readStory(deps, directory, entry)));
};
const matches = (filter, { entry }) => (filter.area === null || entry.area === filter.area) &&
    (filter.id === null || entry.id === filter.id);
/** The stories an `--area` or `--id` names, and the part of the flows directory they own. */
export const selectStories = (stories, filter) => {
    const selected = stories.filter((story) => matches(filter, story));
    const first = selected[0] ?? fail('usage', `no story matches ${JSON.stringify(filter)}`);
    const area = filter.id === null ? filter.area : first.entry.area;
    return { stories: selected, scope: { area, storyId: filter.id } };
};
