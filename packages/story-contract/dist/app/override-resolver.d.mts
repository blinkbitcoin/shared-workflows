import type { Override } from '../domain/override.mts';
import type { Orphan } from '../domain/review.mts';
import type { StepResolver } from '../ports/step-resolver.mts';
import type { StoryScenarios } from './read-stories.mts';
/**
 * Answers a scenario with its reviewed override, if it has one; abstains otherwise. An
 * override reviewed against another version of the scenario is stale: the scenario is held
 * for review (`review.mts`), naming the file and both hashes.
 */
export declare const overrideResolver: (overrides: readonly Override[]) => StepResolver;
/** Overrides no scenario has, such as ones left behind by a renamed or removed scenario. */
export declare const overrideOrphans: (overrides: readonly Override[], stories: readonly StoryScenarios[]) => Orphan[];
