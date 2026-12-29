import type { Requirement } from './requirements.mts';
/**
 * The platform-neutral plan a scenario resolves to: what the resolver builds, what emitters
 * turn into flows and what runners execute. Nothing in it names a test tool.
 */
/**
 * How a step names what it acts on. `textStartsWith` and `textMatches` find text that is only
 * partly fixed (an amount, a name): a literal prefix, or a regular expression the whole text
 * must match. `testId` finds an element by the id the app gives it, for elements that read the
 * same and so cannot be told apart by text or label. `designId` is the extension point for
 * design exports.
 */
export type Selector = {
    readonly kind: 'text';
    readonly value: string;
}
/** Runtime/fixture text (username, address, amount) not checked against static i18n strings. */
 | {
    readonly kind: 'dynamicText';
    readonly value: string;
} | {
    readonly kind: 'textStartsWith';
    readonly value: string;
} | {
    readonly kind: 'textMatches';
    readonly value: string;
}
/** Runtime/fixture regex pattern exempt from static i18n string checks. */
 | {
    readonly kind: 'dynamicTextMatches';
    readonly value: string;
} | {
    readonly kind: 'a11yLabel';
    readonly value: string;
}
/**
 * The element's own id (`testID` in React Native), exactly as the app writes it. It is no
 * text of the app, so it is not checked against the app's strings.
 */
 | {
    readonly kind: 'testId';
    readonly value: string;
} | {
    readonly kind: 'designId';
    readonly value: string;
};
/** Which way a swipe moves. */
export type SwipeDirection = 'up' | 'down' | 'left' | 'right';
/** Parameters of a fixture, as the fixture service receives them. */
export type FixtureParams = Readonly<Record<string, string>>;
export type Action = {
    readonly kind: 'launch';
    readonly clearState: boolean;
    readonly stopApp?: boolean;
} | {
    readonly kind: 'tap';
    readonly target: Selector;
}
/** Types into the focused field, or into `target` after tapping it. */
 | {
    readonly kind: 'type';
    readonly text: string;
    readonly target: Selector | null;
} | {
    readonly kind: 'expectVisible';
    readonly target: Selector;
} | {
    readonly kind: 'expectNotVisible';
    readonly target: Selector;
}
/** Checks `target` is visible below `anchor` on screen. */
 | {
    readonly kind: 'expectBelow';
    readonly target: Selector;
    readonly anchor: Selector;
} | {
    readonly kind: 'expectEnabled';
    readonly target: Selector;
    readonly enabled: boolean;
}
/** Scrolls down once, or until `until` is on screen in `direction` (default down). */
 | {
    readonly kind: 'scroll';
    readonly until: Selector | null;
    readonly direction?: 'up' | 'down';
}
/** Swipes from `from` (a slider's handle), or across the screen (a list pulled down). */
 | {
    readonly kind: 'swipe';
    readonly from: Selector | null;
    readonly direction: SwipeDirection;
}
/**
 * Turns the switch `target` names on or off, unless it is already, then checks it is. `after`
 * is what the app asks for after the tap and before the switch shows its new state, such as
 * a PIN to set; absent when it asks nothing.
 */
 | {
    readonly kind: 'setSwitch';
    readonly target: Selector;
    readonly on: boolean;
    readonly after?: readonly Action[];
}
/** Checks the switch `target` names is on, off, or present in either state (`null`). */
 | {
    readonly kind: 'expectSwitch';
    readonly target: Selector;
    readonly on: boolean | null;
}
/** Takes the device off the network (airplane mode), or back on it. */
 | {
    readonly kind: 'setNetwork';
    readonly online: boolean;
} | {
    readonly kind: 'back';
} | {
    readonly kind: 'openLink';
    readonly url: string;
} | {
    readonly kind: 'background';
}
/** Closes the on-screen keyboard, which can cover what the next step taps. */
 | {
    readonly kind: 'hideKeyboard';
} | {
    readonly kind: 'wait';
    readonly ms: number;
}
/** Brings the app's backend or device into a state, through the consumer's fixture service. */
 | {
    readonly kind: 'runFixture';
    readonly name: string;
    readonly params: FixtureParams;
} | {
    readonly kind: 'setDevSwitch';
    readonly name: string;
    readonly on: boolean;
};
export type ActionKind = Action['kind'];
/** The fields each action carries besides its kind, which an override's actions must have. */
export declare const ACTION_FIELDS: Readonly<Record<ActionKind, readonly string[]>>;
/** The kinds of selector, as an override or an app map spells them. */
export declare const SELECTOR_KINDS: readonly string[];
/** What a selector is, for the message of whatever reads one and finds something else. */
export declare const SELECTOR_SHAPE: string;
export declare const isSelector: (value: unknown) => value is Selector;
/** Every selector an action names, in field order. */
export declare const selectorsOf: (action: Action) => Selector[];
/**
 * The regular expression (its source) a pattern selector stands for, which the whole text must
 * match; null for a selector that names its text exactly.
 */
export declare const selectorPattern: (selector: Selector) => string | null;
/** What the app's strings are looked up by: an exact text, or a pattern one of them matches. */
export type TextLookup = {
    readonly has: (text: string) => boolean;
    readonly matches: (pattern: RegExp) => boolean;
};
/** A pattern selector as a case-blind regular expression the whole text must match. */
export declare const patternOf: (selector: Selector) => RegExp;
/**
 * The texts, accessibility labels and patterns the actions look for that the app does not
 * have, each once, in order; a pattern is named as `prefix…` or `/pattern/`.
 */
export declare const unknownTexts: (actions: readonly Action[], lookup: TextLookup) => string[];
/** The fixtures a plan's actions run, each name once, in order. */
export declare const fixturesOf: (actions: readonly Action[]) => string[];
/** The fixture a plan's variant starts in (`namespaces.mts`); null for none. */
export type PlanFixture = {
    readonly name: string;
    readonly params: FixtureParams;
} | null;
/** One variant of a scenario: the scenario as it runs in one namespace. */
export type ExecutionPlan = {
    readonly storyId: string;
    readonly area: string;
    /** The namespace it runs in (`namespaces.mts`), or null when the consumer has none. */
    readonly namespace: string | null;
    /** The state its fixture brings the app into first (phase 3), or null. */
    readonly fixture: PlanFixture;
    readonly scenario: string;
    /** The scenario's name as a file-name slug, unique within its story. */
    readonly slug: string;
    readonly scenarioHash: string;
    readonly actions: readonly Action[];
    readonly requirements: readonly Requirement[];
};
export declare const stillAtStart: (atStart: boolean, actions: readonly Action[]) => boolean;
/**
 * Whether something on the screen the app is on has been seen to show since it last moved:
 * what makes a check that something is absent mean anything, since anything is absent from a
 * screen still drawing. A check that something shows (or is enabled) proves it; a launch or
 * a move takes the proof away.
 */
export type Proof = {
    readonly proven: boolean;
    readonly unproven: Action | null;
};
/** The proof after the actions, and the first absence check none came before. */
export declare const proofAfter: (proven: boolean, actions: readonly Action[]) => Proof;
