export type CoverageConfig = {
    /** The app's root: the globs, and the paths in the reports, are relative to it. */
    readonly root: string;
    /** The files coverage counts (`app/**\/*.{ts,tsx}`), as globs. */
    readonly include: readonly string[];
    /** Files left out of them (generated code, tests), as globs. */
    readonly exclude: readonly string[];
    /** The script every flow runs after launch to say which story it is (`maestro/story-start.js`). */
    readonly storyScript: string;
    /** Where the fixture service keeps what the app sends while flows run; meant to be ignored. */
    readonly raw: string;
    /** Where `coverage` writes the merged reports (lcov, html, json-summary, per story). */
    readonly out: string;
    /** The product owner's verdicts on uncovered code (`coverage-decisions.json`). */
    readonly decisions: string;
    /** A Jest `coverage-final.json` to compare with; null: none. */
    readonly jest: string | null;
    /** A `knip --reporter json` report to compare with; null: none. */
    readonly knip: string | null;
};
/** The section, or null when the consumer has none (or null) and so collects no coverage. */
export declare const parseCoverageConfig: (raw: unknown) => CoverageConfig | null;
