import { slugify } from './text.mjs';
const tag = (name, value) => value === undefined ? `@${name}` : `@${name}:${value}`;
const metadataTag = ([key, value]) => value === true ? tag(key) : tag(key, slugify(value));
const present = (value, render) => value === null ? [] : [render(value)];
export const storyTags = (story, annotations) => [
    tag('id', story.id),
    tag('area', story.area),
    ...present(story.group, (group) => tag('group', group.slug)),
    ...Object.entries(story.metadata).map(metadataTag),
    ...(annotations.shots.length > 0 ? [tag('shot', story.id)] : []),
    ...present(annotations.noShot, (noShot) => tag('no-shot', slugify(noShot.kind))),
];
