import type { Classification, ScenarioFacts } from '../domain/classify.mts';
import type { ScenarioOutcome } from '../domain/outcome.mts';
import { type Changes, type RefreshReport, type StorySnapshot } from '../domain/refresh.mts';
import type { StatusReport } from '../domain/report.mts';
import type { StoryScenarios } from './read-stories.mts';
export declare const storySnapshots: (stories: readonly StoryScenarios[], classify: (facts: ScenarioFacts) => Classification) => StorySnapshot[];
export declare const refreshReport: (where: {
    readonly from: string | null;
    readonly to: string;
}, changes: Changes, status: StatusReport) => RefreshReport;
/** The variants of the scenarios the refresh added or changed. */
export declare const freshOutcomes: (outcomes: readonly ScenarioOutcome[], changes: Changes) => ScenarioOutcome[];
