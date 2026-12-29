/**
 * The step DSL: what a consumer's step library imports. See docs/steps.md.
 *
 *   import { step, tap, text } from '…/story-contract/src/dsl/index.mts';
 *   export default [step('I tap {string}', (label) => [tap(text(label))])];
 */
export { a11y, back, backend, background, credentials, designId, device, dynamicText, dynamicTextMatches, expectBelow, expectDisabled, expectEnabled, expectNotVisible, expectSwitch, expectVisible, hideKeyboard, launch, openLink, platform, runFixture, scroll, setDevSwitch, setNetwork, setSwitch, swipe, tap, testId, text, textMatches, textStartsWith, type, wait, } from './actions.mjs';
export { fixture, Given, scenarioPreconditions, step, Then, When, } from './steps.mjs';
