/** Where an import puts things, relative to the output directory. */
export const LAYOUT = {
    index: 'index.json',
    source: 'source.json',
    glossary: 'glossary.md',
    upstream: 'upstream',
    shots: 'shots',
};
export const featurePath = (story) => `${story.area}/${story.id}.feature`;
export const upstreamPath = (name) => `${LAYOUT.upstream}/${name}`;
export const shotPath = (name) => `${LAYOUT.shots}/${name}`;
const OWNED = [
    /^[a-z0-9-]+\/[^/]+\.feature$/,
    /^index\.json$/,
    /^source\.json$/,
    /^glossary\.md$/,
    /^upstream\//,
    /^shots\//,
];
/** The files an import writes and may delete; anything else in the directory is left alone. */
export const isImportOwned = (path) => OWNED.some((pattern) => pattern.test(path));
