import type { Action } from './ir.mts';
export type FixtureEntry = {
    readonly description: string;
    /** Each parameter it takes, with what it means and the values it takes. */
    readonly params: ReadonlyMap<string, string>;
};
export type FixtureCatalog = ReadonlyMap<string, FixtureEntry>;
/** The catalog module's default export: `{ <fixture>: { description, params: { <param>: meaning } } }`. */
export declare const parseFixtureCatalog: (raw: unknown, file: string) => FixtureCatalog;
/** What the actions ask of fixtures the catalog does not have, each once, in order. */
export declare const fixtureProblems: (actions: readonly Action[], catalog: FixtureCatalog) => string[];
/** The catalog as the model reads it: each fixture, what it does, and its parameters. */
export declare const describeFixtures: (catalog: FixtureCatalog) => string;
