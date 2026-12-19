import type { Action, FixtureParams } from './ir.mts';
import { type RequirementKind } from './requirements.mts';
import type { Step, StepArgument } from './story.mts';
export type Keyword = 'Given' | 'When' | 'Then';
export declare const effectiveKeywords: (steps: readonly Pick<Step, 'keyword'>[]) => Keyword[];
/** What a builder gets after the expression's parameters. */
export type StepContext = {
    /** The step's keyword; `And` and `But` take the one of the step before. */
    readonly keyword: Keyword;
    /** The step's doc string or data table, or null. */
    readonly argument: StepArgument | null;
    /**
     * The actions that reach the screen a story names (by route or title, through the app
     * map), ending on a check of its first landmark; null when the map cannot tell, which a
     * builder answers to decline the step: it stays pending with the map's reason.
     */
    readonly navigateTo: (screen: string) => readonly Action[] | null;
    /**
     * Whether the app is still where the launch left it: no earlier step (Background steps
     * included) has tapped, typed, scrolled or navigated. A path starts from there, so
     * `navigateTo` declines once the app has moved: reaching the screen from the start would
     * undo what the earlier steps set up.
     */
    readonly atStart: boolean;
    /** The variant's namespace (`custodial`, `non-custodial`, …), or null when none. */
    readonly namespace: string | null;
    /** Declares a requirement dynamically (e.g. only for one namespace). */
    readonly require: (kind: RequirementKind) => void;
};
/**
 * The builder as stored: every parameter as a string, then the context. Null declines the
 * step, which leaves its scenario pending, such as a navigation step naming a screen the
 * library has no route to.
 */
export type StepBuild = (...args: readonly (string | StepContext)[]) => readonly Action[] | null;
export type FixtureRequest = {
    readonly name: string;
    readonly params: FixtureParams;
};
export type StepDefinition = {
    readonly expression: string;
    /** Matches only steps of this keyword; null matches any. */
    readonly keyword: Keyword | null;
    readonly build: StepBuild;
    readonly requires: readonly RequirementKind[];
    /** Fixtures run before the step's own actions. */
    readonly fixtures: readonly FixtureRequest[];
    /** Breaks a tie between definitions matching the same step: the higher one wins. */
    readonly priority: number;
    /** Where it was defined, for messages: the module, relative to the step directory. */
    readonly source: string;
};
/** A step module's default export as definitions tagged with their source, or a failure. */
export declare const stepDefinitionsOf: (source: string, exported: unknown) => StepDefinition[];
