import { fail } from './errors.mjs';
import { featurePath } from './layout.mjs';
import { storyHash, } from './story.mjs';
export const manifestEntry = ({ story, feature, annotations, shotLink, tags, }) => ({
    id: story.id,
    area: story.area,
    group: story.group,
    title: story.title,
    file: featurePath(story),
    metadata: story.metadata,
    tags,
    scenarios: feature.scenarios.map(({ name, hash }) => ({ name, hash })),
    hash: storyHash(story),
    shots: annotations.shots.map(shotLink),
    noShot: annotations.noShot,
    design: null,
});
/** JSON as every generated file writes it: two-space indent and a final newline. */
export const renderJson = (value) => `${JSON.stringify(value, null, 2)}\n`;
export const renderManifest = (entries) => renderJson({ formatVersion: 1, stories: entries });
/** The entries of an index.json; only its shape is checked, its content is verify's job. */
export const parseManifest = (text) => {
    const { stories } = JSON.parse(text);
    return Array.isArray(stories)
        ? stories
        : fail('inconsistent', 'index.json has no "stories" list');
};
