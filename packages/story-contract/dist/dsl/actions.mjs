import { fail } from '../domain/errors.mjs';
import { requirementKind } from '../domain/requirements.mjs';
import { regexError } from '../domain/text.mjs';
/** Builders of the plan IR (`src/domain/ir.mts`), so a step library never spells an object. */
export const text = (value) => ({ kind: 'text', value });
/** Runtime or fixture text (username, address, amount) exempt from static i18n string checks. */
export const dynamicText = (value) => ({ kind: 'dynamicText', value });
/** Text that starts with the prefix, such as a label with an amount after it. */
export const textStartsWith = (prefix) => ({
    kind: 'textStartsWith',
    value: prefix,
});
/**
 * Text the regular expression matches as a whole (any case), such as `Pay .+ sats`. The app
 * must have a string it matches as written, its placeholders included: `.+` where one is.
 */
export const textMatches = (pattern) => {
    const why = regexError(pattern);
    if (why !== null)
        fail('usage', `textMatches(${JSON.stringify(pattern)}): ${why}`);
    return { kind: 'textMatches', value: pattern };
};
/** Runtime or fixture regex pattern exempt from static i18n string checks. */
export const dynamicTextMatches = (pattern) => {
    const why = regexError(pattern);
    if (why !== null)
        fail('usage', `dynamicTextMatches(${JSON.stringify(pattern)}): ${why}`);
    return { kind: 'dynamicTextMatches', value: pattern };
};
/** An accessibility label (`accessibilityLabel` in React Native). */
export const a11y = (value) => ({ kind: 'a11yLabel', value });
/**
 * The element's own id (`testID` in React Native), exactly as the app writes it: for elements
 * that read the same, such as two keys of a keypad, which no text or label tells apart. Prefer
 * `text` or `a11y`, which name what the user sees; an id is not checked against the app.
 */
export const testId = (value) => ({ kind: 'testId', value });
/** An id in a design export; no strategy resolves it yet (docs/roadmap.md). */
export const designId = (value) => ({ kind: 'designId', value });
export const launch = ({ clearState = true, stopApp, } = {}) => ({
    kind: 'launch',
    clearState,
    ...(stopApp === undefined ? {} : { stopApp }),
});
export const tap = (target) => ({ kind: 'tap', target });
/** Types into the focused field, or into `target` after tapping it. */
export const type = (value, target = null) => ({
    kind: 'type',
    text: value,
    target,
});
export const expectVisible = (target) => ({ kind: 'expectVisible', target });
export const expectNotVisible = (target) => ({
    kind: 'expectNotVisible',
    target,
});
/** Checks `target` is visible below `anchor` on screen. */
export const expectBelow = (target, anchor) => ({
    kind: 'expectBelow',
    target,
    anchor,
});
export const expectEnabled = (target, enabled = true) => ({
    kind: 'expectEnabled',
    target,
    enabled,
});
export const expectDisabled = (target) => expectEnabled(target, false);
/** Scrolls down once, or until `until` is on screen in `direction` (default down). */
export const scroll = (until = null, direction) => ({
    kind: 'scroll',
    until,
    ...(direction === undefined ? {} : { direction }),
});
/** Swipes from `from` (a slider's handle), or across the screen when there is none. */
export const swipe = (direction, from = null) => ({
    kind: 'swipe',
    from,
    direction,
});
/**
 * Turns a switch on or off (a no-op when it already is), then checks it; `after`, what the app
 * asks for after the tap before the switch shows its new state (a PIN to set).
 */
export const setSwitch = (target, on, after = []) => ({
    kind: 'setSwitch',
    target,
    on,
    ...(after.length === 0 ? {} : { after }),
});
export const expectSwitch = (target, on = null) => ({
    kind: 'expectSwitch',
    target,
    on,
});
/** Takes the device off the network, or back on it; a flow that does is put back online when it ends. */
export const setNetwork = (online) => ({ kind: 'setNetwork', online });
export const back = () => ({ kind: 'back' });
export const openLink = (url) => ({ kind: 'openLink', url });
export const background = () => ({ kind: 'background' });
export const hideKeyboard = () => ({ kind: 'hideKeyboard' });
export const wait = (ms) => ({ kind: 'wait', ms });
export const runFixture = (name, params = {}) => ({
    kind: 'runFixture',
    name,
    params,
});
export const setDevSwitch = (name, on) => ({
    kind: 'setDevSwitch',
    name,
    on,
});
/** Requirement kinds by category, checked as they are built. */
export const device = (name) => requirementKind(`physical-device:${name}`, 'device()');
export const backend = (name) => requirementKind(`backend:${name}`, 'backend()');
export const credentials = (name) => requirementKind(`credentials:${name}`, 'credentials()');
export const platform = (name) => requirementKind(`platform:${name}`, 'platform()');
