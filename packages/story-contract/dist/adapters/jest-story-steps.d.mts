import type { ExecutionPlan } from '../domain/ir.mts';
import type { IphoneLists } from '../domain/jest-config.mts';
/** The plan's steps, as the lines inside its test's function. */
export declare const jestSteps: ({ storyId, scenario, actions }: Pick<ExecutionPlan, 'storyId' | 'scenario' | 'actions'>, iphone: IphoneLists) => string;
