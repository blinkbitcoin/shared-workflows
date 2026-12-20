/**
 * App-agnostic canonical step matchers for consumer step libraries.
 *
 *   import { standardSteps } from '@blinkbitcoin/story-contract/steps';
 *   export default [...standardSteps()];
 */
import type { StepDefinition } from '../domain/step-definition.mts';
/** Generic tap, type, scroll, swipe, wait, keyboard, back, and deep-link steps. */
export declare const standardInteractionSteps: () => readonly StepDefinition[];
/** Generic app-map-driven navigation steps. */
export declare const standardNavigationSteps: () => readonly StepDefinition[];
/** Generic app lifecycle and network connectivity steps. */
export declare const standardLifecycleSteps: () => readonly StepDefinition[];
/** Generic visibility, absence, enabled/disabled, switch-list, and relative-order assertions. */
export declare const standardAssertionSteps: () => readonly StepDefinition[];
/** All app-agnostic canonical step matchers combined. */
export declare const standardSteps: () => readonly StepDefinition[];
