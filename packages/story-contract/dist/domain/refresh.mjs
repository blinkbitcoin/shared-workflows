export const CHANGES = ['added', 'changed', 'removed'];
/** What happened to an item of `after`: added, changed, or nothing. */
const changeOf = (was, item) => {
    if (was === undefined)
        return [{ item, change: 'added' }];
    return was.hash === item.hash ? [] : [{ item, change: 'changed' }];
};
/** What happened to each key between the two maps: added, changed or removed. */
const changesOf = (before, after) => [
    ...[...after].flatMap(([key, item]) => changeOf(before.get(key), item)),
    ...[...before]
        .filter(([key]) => !after.has(key))
        .map(([, item]) => ({ item, change: 'removed' })),
];
const scenarioMap = (stories) => new Map(stories.flatMap((story) => story.scenarios.map((scenario) => [scenario.key, { ...scenario, area: story.area }])));
/** The stories and scenarios added, changed and removed from `before` to `after`. */
export const diffSnapshots = (before, after) => ({
    stories: changesOf(new Map(before.map((story) => [story.id, story])), new Map(after.map((story) => [story.id, story]))).map(({ item, change }) => ({ id: item.id, area: item.area, change })),
    scenarios: changesOf(scenarioMap(before), scenarioMap(after)).map(({ item, change }) => ({
        ...item,
        change,
    })),
});
/** The keys of the scenarios a refresh added or changed: what its proposals are for. */
export const freshKeys = (changes) => new Set(changes.scenarios.filter((item) => item.change !== 'removed').map((item) => item.key));
