import { LAYOUT } from './layout.mjs';
import { storyTags } from './tags.mjs';
import { sameStrings } from './text.mjs';
/*
 * The offline checks of an imported tree against its own manifest: what `verify` runs where
 * the source cannot be reached. Each answers a list of problems, empty when all is well.
 */
const LINK = /^[a-z][a-z0-9+.-]*:\/\//;
/**
 * The tags an entry's feature file must carry: the import's, derived as the import derives
 * them, then the story's own.
 */
export const entryTags = (entry) => [
    ...storyTags(entry, { shots: entry.shots, noShot: entry.noShot }),
    ...entry.tags,
];
const scenarioKeys = (scenarios) => scenarios.map(({ name, hash }) => `${name} ${hash}`);
export const featureProblems = (entry, feature) => {
    const tags = entryTags(entry);
    return [
        ...(sameStrings(feature.tags, tags)
            ? []
            : [`${entry.file}: tags ${feature.tags.join(' ')}, index.json says ${tags.join(' ')}`]),
        ...(sameStrings(scenarioKeys(feature.scenarios), scenarioKeys(entry.scenarios))
            ? []
            : [`${entry.file}: scenarios differ from index.json`]),
    ];
};
const duplicates = (values) => [
    ...new Set(values.filter((value, index) => values.indexOf(value) !== index)),
];
/** Files the manifest needs that are missing, features it does not list, ids it lists twice. */
export const treeProblems = (entries, present) => {
    const features = new Set(entries.map((entry) => entry.file));
    const shots = entries.flatMap((entry) => entry.shots.filter((shot) => !LINK.test(shot)));
    const required = [LAYOUT.source, LAYOUT.glossary, ...features, ...shots];
    return [
        ...required.filter((path) => !present.has(path)).map((path) => `missing: ${path}`),
        ...[...present]
            .filter((path) => path.endsWith('.feature') && !features.has(path))
            .map((path) => `not in index.json: ${path}`),
        ...duplicates(entries.map((entry) => entry.id)).map((id) => `listed twice in index.json: ${id}`),
    ];
};
