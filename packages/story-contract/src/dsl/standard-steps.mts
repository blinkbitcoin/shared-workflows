/**
 * App-agnostic canonical step matchers for consumer step libraries.
 *
 *   import { standardSteps } from '@blinkbitcoin/story-contract/steps';
 *   export default [...standardSteps()];
 */
import type { StepContext, StepDefinition } from '../domain/step-definition.mts';
import { escapeRegex } from '../domain/text.mts';
import {
  a11y,
  back,
  background,
  dynamicText,
  dynamicTextMatches,
  expectBelow,
  expectDisabled,
  expectEnabled,
  expectNotVisible,
  expectSwitch,
  expectVisible,
  Given,
  hideKeyboard,
  launch,
  openLink,
  scroll,
  setNetwork,
  step,
  swipe,
  Then,
  tap,
  text,
  textStartsWith,
  type,
  When,
  wait,
} from './index.mts';

const tapText = (label: string) => [tap(text(label))];
const typeThenTap = (value: string, label: string) => [type(value), tap(text(label))];
const textContaining = (value: string) =>
  dynamicTextMatches(`[\\s\\S]*${escapeRegex(value)}[\\s\\S]*`);
const reach = (screen: string, { navigateTo }: StepContext) => navigateTo(screen);
const open = (label: string, context: StepContext) => reach(label, context) ?? tapText(label);

type Direction = 'up' | 'down' | 'left' | 'right';
const DIRECTIONS: ReadonlySet<string> = new Set<Direction>(['up', 'down', 'left', 'right']);
const directionOf = (word: string): Direction | null =>
  DIRECTIONS.has(word) ? (word as Direction) : null;

/** Generic tap, type, scroll, swipe, wait, keyboard, back, and deep-link steps. */
export const standardInteractionSteps = (): readonly StepDefinition[] => [
  step('I tap {string}', tapText),
  step('I press {string}', tapText),
  step('I choose {string}', tapText),
  step('they tap {string}', tapText),
  step('the user taps {string}', tapText),
  step('I tap {string} and {string}', (first, second) => [tap(text(first)), tap(text(second))]),
  step('I tap text containing {string}', (value) => [tap(textContaining(value))]),
  When('I tap the {string} icon', (label) => [tap(a11y(label))]),
  When('I tap the {string} input', (label) => [tap(a11y(label))]),
  When('I tap the {string} button', (label) => [hideKeyboard(), tap(a11y(`${label} button`))]),
  When('I tap the {string} action button', (label) => [tap(a11y(`${label} button`))]),
  step('I type {string}', (value) => [type(value)]),
  step('I enter {string}', (value) => [type(value)]),
  step('I type {string} and press {string}', typeThenTap),
  step('I type {string} and tap {string}', typeThenTap),
  step('I type {string} in the {string} field', (value, field) => [
    type(value, text(field)),
    hideKeyboard(),
  ]),
  When('I tick {string} and press {string}', (box, label) => [tap(text(box)), tap(text(label))]),
  When('I scroll to {string}', (label) => [scroll(text(label))]),
  When('I scroll up to {string}', (label) => [scroll(text(label), 'up')]),
  When('I scroll to and tap {string}', (label) => [scroll(text(label)), tap(text(label))]),
  When('I expand {string}', (label) => [scroll(text(label)), tap(text(label))]),
  step('I pull the list down', () => [swipe('down')]),
  When('I pull to refresh', () => [swipe('down')]),
  When('I swipe {word}', (word) => {
    const direction = directionOf(word);
    return direction === null ? null : [swipe(direction)];
  }),
  When('I swipe {word} on {string}', (word, label) => {
    const direction = directionOf(word);
    return direction === null ? null : [swipe(direction, text(label))];
  }),
  When('I hide the keyboard', () => [hideKeyboard()]),
  step('I press back', () => [back()]),
  When('I wait {int} seconds', (seconds) => [wait(Number(seconds) * 1000)]),
  When('I open the deep link {string}', (url) => [openLink(url)]),
];

/** Generic app-map-driven navigation steps. */
export const standardNavigationSteps = (): readonly StepDefinition[] => [
  Given('I am on {string}', reach),
  step('I open the {string} screen', reach),
  step('I open {string}', open),
  step('they open {string}', open),
  step('the user opens {string}', open),
  step('they open the {string} tab', open),
  step('the user opens the {string} tab', open),
  step('I open {string} and tap {string}', (first, second, context) => [
    ...open(first, context),
    tap(text(second)),
  ]),
];

/** Generic app lifecycle and network connectivity steps. */
export const standardLifecycleSteps = (): readonly StepDefinition[] => [
  step('I open the app', () => [launch({ clearState: false, stopApp: true })]),
  When('I restart the app', () => [launch({ clearState: false, stopApp: true })]),
  When('I background and return to the app', () => [background(), launch({ clearState: false })]),
  Given('no connection', () => [setNetwork(false)]),
  When('I go offline', () => [setNetwork(false)]),
  When('I go back online', () => [setNetwork(true)]),
  step('the connection drops', () => [setNetwork(false)]),
  step('the connection returns', () => [setNetwork(true)]),
  step('the connection returns and the user taps {string}', (label) => [
    setNetwork(true),
    tap(text(label)),
  ]),
];

/** Generic visibility, absence, enabled/disabled, switch-list, and relative-order assertions. */
export const standardAssertionSteps = (): readonly StepDefinition[] => [
  Then('I see text starting with {string}', (prefix) => [expectVisible(textStartsWith(prefix))]),
  Then('I see text containing {string}', (value) => [expectVisible(textContaining(value))]),
  Then('I see the {string} icon', (label) => [expectVisible(a11y(label))]),
  Then('I do not see {string}', (label) => [expectNotVisible(text(label))]),
  Then('I do not see text {string}', (value) => [expectNotVisible(dynamicText(value))]),
  Then('I do not see text starting with {string}', (prefix) => [
    expectNotVisible(textStartsWith(prefix)),
  ]),
  Then('there is no {string}', (label) => [expectNotVisible(text(label))]),
  Then('there is no {string} row', (label) => [expectNotVisible(text(label))]),
  Then('there is no {string} button', (label) => [expectNotVisible(text(label))]),
  Then('no {string} button is shown', (label) => [expectNotVisible(text(label))]),
  Then('there is no {string} group', (label) => [expectNotVisible(text(label))]),
  Then('{string} is enabled', (label) => [expectEnabled(text(label))]),
  Then('the {string} button is enabled', (label) => [expectEnabled(text(label))]),
  Then('the {string} button is disabled', (label) => [expectDisabled(text(label))]),
  Then('the button reads {string} and is disabled', (label) => [expectDisabled(text(label))]),
  Then('{string} is below {string}', (target, anchor) => [expectBelow(text(target), text(anchor))]),
  Then('the top row shows {string} and the bottom row shows {string}', (top, bottom) => [
    expectVisible(text(top)),
    expectBelow(text(bottom), text(top)),
  ]),
  Then('the top row shows text {string} and the bottom row shows text {string}', (top, bottom) => [
    expectVisible(dynamicText(top)),
    expectBelow(dynamicText(bottom), dynamicText(top)),
  ]),
  Then('the {string} screen opens with the {string}, {string} and {string} switches', (...args) => {
    const [screen, first, second, third] = args;
    return [
      expectVisible(text(screen)),
      expectSwitch(text(first)),
      expectSwitch(text(second)),
      expectSwitch(text(third)),
    ];
  }),
];

/** All app-agnostic canonical step matchers combined. */
export const standardSteps = (): readonly StepDefinition[] => [
  ...standardInteractionSteps(),
  ...standardNavigationSteps(),
  ...standardLifecycleSteps(),
  ...standardAssertionSteps(),
];
