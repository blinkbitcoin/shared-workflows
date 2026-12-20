export type StoryGroup = {
    readonly name: string;
    readonly slug: string;
};
/** The `_Key_` and `_Key: value_` lines under a story heading, keyed by the slug of Key. */
export type StoryMetadata = Readonly<Record<string, string | true>>;
/** One user story as its author wrote it: prose plus one Gherkin block, kept verbatim. */
export type Story = {
    readonly id: string;
    readonly area: string;
    readonly title: string;
    readonly group: StoryGroup | null;
    readonly metadata: StoryMetadata;
    readonly prose: readonly string[];
    readonly gherkin: readonly string[];
    readonly origin: {
        readonly file: string;
        readonly line: number;
    };
};
export type AreaDocument = {
    readonly area: string;
    readonly title: string;
    readonly stories: readonly Story[];
};
/** A Gherkin step's argument: a doc string or a data table under the step line. */
export type StepArgument = {
    readonly kind: 'docString';
    readonly content: string;
    readonly mediaType: string | null;
} | {
    readonly kind: 'dataTable';
    readonly rows: readonly (readonly string[])[];
};
export type Step = {
    readonly keyword: string;
    readonly text: string;
    readonly argument?: StepArgument;
};
export type Scenario = {
    readonly name: string;
    /** Every step it runs: its Background's first (the feature's, then its Rule's), then its own. */
    readonly steps: readonly Step[];
    readonly hash: string;
    /** How many of its first steps come from a Background; absent when none do. */
    readonly background?: number;
    /** The tags of its Rule, then its own and its Examples', with their `@`; absent when none. */
    readonly tags?: readonly string[];
};
/** What a Gherkin parser reads back from a feature file. */
export type ParsedFeature = {
    readonly name: string;
    readonly tags: readonly string[];
    readonly scenarios: readonly Scenario[];
};
/** A Gherkin step line (`When I tap "Send"`) as a step, or null when it is not one. */
export declare const parseStepLine: (line: string) => Step | null;
/** The hash of a scenario's name and steps; a step's argument counts only when it has one. */
export declare const scenarioHash: (name: string, steps: readonly Step[]) => string;
/** The hash of what the author wrote; it ignores where the story came from and its shots. */
export declare const storyHash: (story: Story) => string;
