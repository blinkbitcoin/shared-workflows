import { fail } from '../domain/errors.mjs';
import { featurePath, LAYOUT, shotPath, upstreamPath } from '../domain/layout.mjs';
import { manifestEntry, renderJson, renderManifest, } from '../domain/manifest.mjs';
import { parseNoShots, planShots, shotsByStory, } from '../domain/shots.mjs';
import { assertUniqueIds } from '../domain/stories.mjs';
import { storyTags } from '../domain/tags.mjs';
import { sameStrings, toBytes, toText } from '../domain/text.mjs';
const SHOT_LINKS = {
    copy: () => shotPath,
    link: (snapshot) => (name) => `${snapshot.browseUrl}/${LAYOUT.shots}/${name}`,
};
const annotator = (snapshot) => {
    const shots = shotsByStory(snapshot.shots);
    const noShots = parseNoShots(toText(snapshot.noShots.bytes));
    return (id) => ({ shots: shots.get(id) ?? [], noShot: noShots.get(id) ?? null });
};
/**
 * Renders a story, then reads it back with the Gherkin parser to prove the file is sound: it
 * has the import's tags, then the story's own (those its Feature carries upstream), and its
 * scenarios.
 */
const renderStory = (deps, story, context) => {
    const { snapshot, annotate, shotLink } = context;
    const annotations = annotate(story.id);
    const tags = storyTags(story, annotations);
    const path = featurePath(story);
    const own = deps.features.parse(path, story.gherkin.join('\n')).tags;
    const text = deps.writer.render(story, {
        repo: snapshot.repo,
        path: snapshot.path,
        tags,
    });
    const feature = deps.features.parse(path, text);
    if (!sameStrings(feature.tags, [...tags, ...own]) || feature.scenarios.length === 0) {
        fail('invalid-feature', `${path}: reads back with tags ${feature.tags.join(' ')} and ${feature.scenarios.length} scenarios`);
    }
    return {
        file: { path, bytes: toBytes(text) },
        entry: manifestEntry({ story, feature, annotations, shotLink, tags: own }),
    };
};
const sourceRecord = (snapshot, settings, shots) => ({
    repo: snapshot.repo,
    ref: settings.ref,
    sha: snapshot.sha,
    path: snapshot.path,
    files: [...snapshot.areas, snapshot.glossary, snapshot.noShots, snapshot.decisions]
        .map((file) => file.name)
        .toSorted(),
    shots,
});
const verbatimFiles = (snapshot, shots) => [
    { path: LAYOUT.glossary, bytes: snapshot.glossary.bytes },
    { path: upstreamPath(snapshot.noShots.name), bytes: snapshot.noShots.bytes },
    { path: upstreamPath(snapshot.decisions.name), bytes: snapshot.decisions.bytes },
    ...(shots.mode === 'copy'
        ? snapshot.shots.map((shot) => ({ path: shotPath(shot.name), bytes: shot.bytes }))
        : []),
];
export const planImport = (deps, snapshot, settings) => {
    const stories = snapshot.areas.flatMap((file) => deps.parser.parse(file).stories);
    assertUniqueIds(stories);
    const shots = planShots(snapshot.shots, settings.shotsLimitBytes);
    const context = {
        snapshot,
        annotate: annotator(snapshot),
        shotLink: SHOT_LINKS[shots.mode](snapshot),
    };
    const rendered = stories.map((story) => renderStory(deps, story, context));
    const entries = rendered.map(({ entry }) => entry);
    const files = [
        ...rendered.map(({ file }) => file),
        { path: LAYOUT.index, bytes: toBytes(renderManifest(entries)) },
        { path: LAYOUT.source, bytes: toBytes(renderJson(sourceRecord(snapshot, settings, shots))) },
        ...verbatimFiles(snapshot, shots),
    ];
    return { files, entries, shots };
};
