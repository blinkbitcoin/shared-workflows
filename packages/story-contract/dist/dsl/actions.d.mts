import type { Action, FixtureParams, Selector, SwipeDirection } from '../domain/ir.mts';
import { type RequirementKind } from '../domain/requirements.mts';
/** Builders of the plan IR (`src/domain/ir.mts`), so a step library never spells an object. */
export declare const text: (value: string) => Selector;
/** Runtime or fixture text (username, address, amount) exempt from static i18n string checks. */
export declare const dynamicText: (value: string) => Selector;
/** Text that starts with the prefix, such as a label with an amount after it. */
export declare const textStartsWith: (prefix: string) => Selector;
/**
 * Text the regular expression matches as a whole (any case), such as `Pay .+ sats`. The app
 * must have a string it matches as written, its placeholders included: `.+` where one is.
 */
export declare const textMatches: (pattern: string) => Selector;
/** Runtime or fixture regex pattern exempt from static i18n string checks. */
export declare const dynamicTextMatches: (pattern: string) => Selector;
/** An accessibility label (`accessibilityLabel` in React Native). */
export declare const a11y: (value: string) => Selector;
/**
 * The element's own id (`testID` in React Native), exactly as the app writes it: for elements
 * that read the same, such as two keys of a keypad, which no text or label tells apart. Prefer
 * `text` or `a11y`, which name what the user sees; an id is not checked against the app.
 */
export declare const testId: (value: string) => Selector;
/** An id in a design export; no strategy resolves it yet (docs/roadmap.md). */
export declare const designId: (value: string) => Selector;
export declare const launch: ({ clearState, stopApp, }?: {
    clearState?: boolean;
    stopApp?: boolean;
}) => Action;
export declare const tap: (target: Selector) => Action;
/** Types into the focused field, or into `target` after tapping it. */
export declare const type: (value: string, target?: Selector | null) => Action;
export declare const expectVisible: (target: Selector) => Action;
export declare const expectNotVisible: (target: Selector) => Action;
/** Checks `target` is visible below `anchor` on screen. */
export declare const expectBelow: (target: Selector, anchor: Selector) => Action;
export declare const expectEnabled: (target: Selector, enabled?: boolean) => Action;
export declare const expectDisabled: (target: Selector) => Action;
/** Scrolls down once, or until `until` is on screen in `direction` (default down). */
export declare const scroll: (until?: Selector | null, direction?: 'up' | 'down') => Action;
/** Swipes from `from` (a slider's handle), or across the screen when there is none. */
export declare const swipe: (direction: SwipeDirection, from?: Selector | null) => Action;
/**
 * Turns a switch on or off (a no-op when it already is), then checks it; `after`, what the app
 * asks for after the tap before the switch shows its new state (a PIN to set).
 */
export declare const setSwitch: (target: Selector, on: boolean, after?: readonly Action[]) => Action;
export declare const expectSwitch: (target: Selector, on?: boolean | null) => Action;
/** Takes the device off the network, or back on it; a flow that does is put back online when it ends. */
export declare const setNetwork: (online: boolean) => Action;
export declare const back: () => Action;
export declare const openLink: (url: string) => Action;
export declare const background: () => Action;
export declare const hideKeyboard: () => Action;
export declare const wait: (ms: number) => Action;
export declare const runFixture: (name: string, params?: FixtureParams) => Action;
export declare const setDevSwitch: (name: string, on: boolean) => Action;
/** Requirement kinds by category, checked as they are built. */
export declare const device: (name: string) => RequirementKind;
export declare const backend: (name: string) => RequirementKind;
export declare const credentials: (name: string) => RequirementKind;
export declare const platform: (name: string) => RequirementKind;
