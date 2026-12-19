export type StoryCoverageOptions = {
    /** The consumer's story-contract config, as its module exports it. */
    readonly config: unknown;
    /** The config module's directory, which its paths start from. */
    readonly configDir: string;
    /** Where the app sends its coverage: the fixture service, as the device reaches it. */
    readonly url: string;
    /** The app's entry module (`index.tsx`), absolute: it requires the coverage module first. */
    readonly main: string;
};
/** What the transformer is told: `metro-transformer.mts`. */
export type TransformerSettings = {
    /** The consumer's own Babel transformer, which every file goes on to. */
    readonly upstream: string;
    readonly root: string;
    readonly include: readonly string[];
    readonly exclude: readonly string[];
    readonly url: string;
    /** The coverage module, into which the transformer writes the URL. */
    readonly entry: string;
    /** The app's entry module, which the transformer has require the coverage module first. */
    readonly main: string;
};
export declare const SETTINGS_ENV = "STORY_COVERAGE_TRANSFORMER";
/** The parts of a Metro config this touches. */
type MetroConfig = {
    readonly transformer?: {
        readonly babelTransformerPath?: string;
    };
    readonly resolver?: {
        readonly blockList?: RegExp | readonly RegExp[];
    };
};
export declare const COVERAGE_ENTRY: string;
export declare const COVERAGE_TRANSFORMER: string;
/** The consumer's config, with what a coverage run changes. */
export type WithStoryCoverage<Config extends MetroConfig> = Config & {
    readonly transformer: NonNullable<Config['transformer']> & {
        babelTransformerPath: string;
    };
    readonly resolver: NonNullable<Config['resolver']> & {
        readonly blockList: RegExp[];
    };
};
export declare const withStoryCoverage: <Config extends MetroConfig>(config: Config, options: StoryCoverageOptions) => WithStoryCoverage<Config>;
export {};
