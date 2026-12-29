import { escapeRegex } from './text.mjs';
/** The fields each action carries besides its kind, which an override's actions must have. */
export const ACTION_FIELDS = {
    launch: ['clearState'],
    tap: ['target'],
    type: ['text', 'target'],
    expectVisible: ['target'],
    expectNotVisible: ['target'],
    expectBelow: ['target', 'anchor'],
    expectEnabled: ['target', 'enabled'],
    scroll: ['until'],
    swipe: ['from', 'direction'],
    setSwitch: ['target', 'on'],
    expectSwitch: ['target', 'on'],
    setNetwork: ['online'],
    back: [],
    openLink: ['url'],
    background: [],
    hideKeyboard: [],
    wait: ['ms'],
    runFixture: ['name', 'params'],
    setDevSwitch: ['name', 'on'],
};
/** Every kind of selector, each once: a kind added to `Selector` does not compile until it is here. */
const KINDS = {
    text: true,
    dynamicText: true,
    textStartsWith: true,
    textMatches: true,
    dynamicTextMatches: true,
    a11yLabel: true,
    testId: true,
    designId: true,
};
/** The kinds of selector, as an override or an app map spells them. */
export const SELECTOR_KINDS = Object.keys(KINDS);
/** What a selector is, for the message of whatever reads one and finds something else. */
export const SELECTOR_SHAPE = `{ kind: ${SELECTOR_KINDS.join(' | ')}, value: "…" }`;
export const isSelector = (value) => typeof value === 'object' &&
    value !== null &&
    Object.hasOwn(KINDS, value.kind) &&
    typeof value.value === 'string';
/** Every selector an action names, in field order. */
export const selectorsOf = (action) => [
    ...Object.values(action).filter(isSelector),
    // What a switch asks for after its tap names texts of its own, checked as any step's are.
    ...(action.kind === 'setSwitch' ? (action.after ?? []).flatMap(selectorsOf) : []),
];
/**
 * The regular expression (its source) a pattern selector stands for, which the whole text must
 * match; null for a selector that names its text exactly.
 */
export const selectorPattern = (selector) => {
    if (selector.kind === 'textStartsWith')
        return `${escapeRegex(selector.value)}.*`;
    return selector.kind === 'textMatches' || selector.kind === 'dynamicTextMatches'
        ? selector.value
        : null;
};
/** A prefix's own words: its trailing punctuation and spaces dropped (`Language: ` → `Language`). */
const prefixWords = (prefix) => prefix.replace(/[^\p{L}\p{N}]+$/u, '');
/** The literal text a pattern is apart from a leading or trailing `.*`, or null when it has more. */
const literalOf = (pattern) => {
    const core = pattern.replace(/^\.\*/, '').replace(/\.\*$/, '');
    return /(?<!\\)[.*+?^${}()|[\]]/.test(core) ? null : core.replace(/\\(.)/g, '$1');
};
/**
 * Whether the app has the prefix: one of its strings, as written, starts with it, or it is
 * one of the app's texts followed by punctuation (a Settings row's `Language: ` before its
 * value).
 */
const hasPrefix = (prefix, lookup) => lookup.matches(patternOf({ kind: 'textStartsWith', value: prefix })) ||
    (prefixWords(prefix) !== '' && lookup.has(prefixWords(prefix)));
/**
 * Whether the app has the pattern: one of its strings, as written, matches it, or it is one
 * of the app's texts with `.*` before or after it (`.*Level ONE`: text ending in it).
 */
const hasPattern = (pattern, lookup) => {
    if (lookup.matches(patternOf({ kind: 'textMatches', value: pattern })))
        return true;
    const literal = literalOf(pattern);
    return literal !== null && literal !== '' && lookup.has(literal);
};
/** How each kind of selector is checked against the app's strings, and named when missing. */
const TEXT_CHECKS = {
    text: ({ value }, lookup) => (lookup.has(value) ? null : value),
    a11yLabel: ({ value }, lookup) => (lookup.has(value) ? null : value),
    textStartsWith: ({ value }, lookup) => (hasPrefix(value, lookup) ? null : `${value}…`),
    textMatches: ({ value }, lookup) => (hasPattern(value, lookup) ? null : `/${value}/`),
};
/** A pattern selector as a case-blind regular expression the whole text must match. */
export const patternOf = (selector) => new RegExp(`^(?:${selectorPattern(selector) ?? escapeRegex(selector.value)})$`, 'is');
/**
 * The texts, accessibility labels and patterns the actions look for that the app does not
 * have, each once, in order; a pattern is named as `prefix…` or `/pattern/`.
 */
export const unknownTexts = (actions, lookup) => [
    ...new Set(actions
        .flatMap(selectorsOf)
        .flatMap((selector) => TEXT_CHECKS[selector.kind]?.(selector, lookup) ?? [])),
];
/** The fixtures a plan's actions run, each name once, in order. */
export const fixturesOf = (actions) => [
    ...new Set(actions.flatMap((action) => (action.kind === 'runFixture' ? [action.name] : []))),
];
/**
 * Whether the app is still where a launch leaves it after these actions, given whether it was
 * before: a launch puts it back at the start; a tap, typing, a scroll, Back, a link or going
 * to the background moves it; checks, waits, fixtures and switches leave it where it is.
 */
const MOVES = new Set([
    'tap',
    'type',
    'scroll',
    'back',
    'openLink',
    'background',
]);
export const stillAtStart = (atStart, actions) => actions.reduce((at, action) => (action.kind === 'launch' ? true : at && !MOVES.has(action.kind)), atStart);
const PROVES = new Set(['expectVisible', 'expectBelow', 'expectEnabled']);
const nextProof = (proof, action) => {
    if (action.kind === 'launch' || MOVES.has(action.kind))
        return { ...proof, proven: false };
    if (PROVES.has(action.kind))
        return { ...proof, proven: true };
    const unproven = action.kind === 'expectNotVisible' && !proof.proven ? action : null;
    return { proven: proof.proven, unproven: proof.unproven ?? unproven };
};
/** The proof after the actions, and the first absence check none came before. */
export const proofAfter = (proven, actions) => actions.reduce(nextProof, { proven, unproven: null });
