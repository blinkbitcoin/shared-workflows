import { type TransformerSettings } from './metro.mts';
export type TransformArgs = {
    readonly filename: string;
    readonly src: string;
    readonly options: {
        readonly projectRoot: string;
    };
    readonly plugins?: readonly unknown[];
};
/** What a Babel transformer answers: the file's syntax tree, and more Metro keeps. */
export type Transformed = {
    readonly ast?: unknown;
} & Readonly<Record<string, unknown>>;
export type Upstream = {
    transform(args: TransformArgs): Transformed | Promise<Transformed>;
    getCacheKey?(): string;
};
/** The part of `@babel/core` the instrumentation runs on. */
export type Babel = {
    transformFromAstSync(ast: unknown, code: string, options: Readonly<Record<string, unknown>>): {
        readonly ast?: unknown;
    } | null;
};
/** What the coverage module says in place of the URL. */
export declare const URL_PLACEHOLDER = "'__STORY_COVERAGE_URL__'";
type Tools = {
    readonly upstream: Upstream;
    readonly istanbul: unknown;
    readonly babel: Babel;
};
export declare const coverageTransformer: (settings: TransformerSettings, tools: Tools) => {
    transform: (args: TransformArgs) => Promise<Transformed>;
    getCacheKey: () => string;
};
/** The settings `withStoryCoverage` put in the environment. */
export declare const settingsFrom: (value: string | undefined) => TransformerSettings;
/** What Metro calls. */
export declare const { transform, getCacheKey }: {
    transform: (args: TransformArgs) => Promise<Transformed>;
    getCacheKey: () => string;
};
export {};
