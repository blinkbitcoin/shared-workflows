import type { ExecutionPlan } from '../domain/ir.mts';
import type { IphoneLists } from '../domain/jest-config.mts';
type Labels = IphoneLists['labels'][string]['words'];
/** The plan's steps, as the lines inside its test's function. */
export declare const jestSteps: ({ storyId, actions }: Pick<ExecutionPlan, 'storyId' | 'actions'>, iphone: IphoneLists) => string;
/** A label of a story that none of its tests that run names: it would stand there unused. */
export declare const unusedLabel: (tests: readonly string[], words: Labels) => string | undefined;
export {};
