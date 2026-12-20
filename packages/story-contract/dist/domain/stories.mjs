import { fail } from './errors.mjs';
const where = (story) => `${story.origin.file}:${story.origin.line}`;
export const assertUniqueIds = (stories) => {
    const seen = new Map();
    for (const story of stories) {
        const first = seen.get(story.id);
        if (first)
            fail('duplicate-id', `${story.id} appears twice: ${where(first)} and ${where(story)}`);
        seen.set(story.id, story);
    }
};
const countBy = (values) => values.reduce((counts, value) => {
    counts[value] = (counts[value] ?? 0) + 1;
    return counts;
}, {});
export const summarize = (entries) => ({
    stories: entries.length,
    scenarios: entries.reduce((total, entry) => total + entry.scenarios.length, 0),
    multiScenario: entries.filter((entry) => entry.scenarios.length > 1).length,
    areas: countBy(entries.map((entry) => entry.area)),
});
