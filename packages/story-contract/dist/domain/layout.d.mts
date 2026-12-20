import type { Story } from './story.mts';
/** Where an import puts things, relative to the output directory. */
export declare const LAYOUT: {
    readonly index: 'index.json';
    readonly source: 'source.json';
    readonly glossary: 'glossary.md';
    readonly upstream: 'upstream';
    readonly shots: 'shots';
};
export declare const featurePath: (story: Pick<Story, 'area' | 'id'>) => string;
export declare const upstreamPath: (name: string) => string;
export declare const shotPath: (name: string) => string;
/** The files an import writes and may delete; anything else in the directory is left alone. */
export declare const isImportOwned: (path: string) => boolean;
