import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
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
  hideKeyboard,
  launch,
  openLink,
  runFixture,
  scenarioPreconditions,
  scroll,
  setNetwork,
  swipe,
  tap,
  text,
  textStartsWith,
  type,
  wait,
} from '../../../src/dsl/index.mts';
import { standardSteps } from '../../../src/dsl/standard-steps.mts';
import { i18nStringCatalog, jsonAppMap, stepTester } from '../../../src/testing/index.mts';

const STRINGS = {
  Send: 'Send',
  Receive: 'Receive',
  Continue: 'Continue',
  'Continue button': 'Continue button',
  Accept: 'Accept',
  Settings: 'Settings',
  Search: 'Search',
  Help: 'Help',
  Notifications: 'Notifications',
  Payments: 'Payments',
  Security: 'Security',
  Marketing: 'Marketing',
  Dollar: 'Dollar',
  Bitcoin: 'Bitcoin',
  'Transfer funds': 'Transfer funds',
  'Try again': 'Try again',
};

const APP_MAP = jsonAppMap({
  navigators: [{ name: 'Root', kind: 'stack', host: null }],
  screens: [
    {
      route: 'Settings',
      navigator: 'Root',
      titles: ['Settings'],
      reach: {
        from: null,
        actions: [{ kind: 'tap', target: { kind: 'a11yLabel', value: 'Settings' } }],
      },
      landmarks: [],
      requires: [],
    },
  ],
});

const steps = stepTester(standardSteps(), i18nStringCatalog(STRINGS), APP_MAP);

describe('standardSteps', () => {
  it('resolves generic interaction, navigation, lifecycle, and assertion steps', async () => {
    const cases: readonly (readonly [string, unknown])[] = [
      ['When I tap "Send"', [tap(text('Send'))]],
      ['When I press "Send"', [tap(text('Send'))]],
      ['When I choose "Send"', [tap(text('Send'))]],
      ['When they tap "Send"', [tap(text('Send'))]],
      ['When the user taps "Send"', [tap(text('Send'))]],
      ['When I tap "Send" and "Receive"', [tap(text('Send')), tap(text('Receive'))]],
      [
        'When I tap text containing "EUR - Euro"',
        [tap(dynamicTextMatches('[\\s\\S]*EUR - Euro[\\s\\S]*'))],
      ],
      ['When I tap the "Settings" icon', [tap(a11y('Settings'))]],
      ['When I tap the "Search" input', [tap(a11y('Search'))]],
      ['When I tap the "Continue" button', [hideKeyboard(), tap(a11y('Continue button'))]],
      ['When I tap the "Continue" action button', [tap(a11y('Continue button'))]],
      ['When I type "hello"', [type('hello')]],
      ['When I enter "hello"', [type('hello')]],
      ['When I type "hello" and press "Continue"', [type('hello'), tap(text('Continue'))]],
      ['When I type "hello" and tap "Continue"', [type('hello'), tap(text('Continue'))]],
      [
        'When I type "hello" in the "Search" field',
        [type('hello', text('Search')), hideKeyboard()],
      ],
      ['When I tick "Accept" and press "Continue"', [tap(text('Accept')), tap(text('Continue'))]],
      ['When I scroll to "Help"', [scroll(text('Help'))]],
      ['When I scroll up to "Help"', [scroll(text('Help'), 'up')]],
      ['When I scroll to and tap "Help"', [scroll(text('Help')), tap(text('Help'))]],
      ['When I expand "Help"', [scroll(text('Help')), tap(text('Help'))]],
      ['When I pull the list down', [swipe('down')]],
      ['When I pull to refresh', [swipe('down')]],
      ['When I swipe left', [swipe('left')]],
      ['When I swipe right on "Send"', [swipe('right', text('Send'))]],
      ['When I hide the keyboard', [hideKeyboard()]],
      ['When I press back', [back()]],
      ['When I wait 3 seconds', [wait(3000)]],
      ['When I open the deep link "blink://send"', [openLink('blink://send')]],
      ['Given I am on "Settings"', [tap(a11y('Settings'))]],
      ['When I open the "Settings" screen', [tap(a11y('Settings'))]],
      ['When I open "Settings"', [tap(a11y('Settings'))]],
      ['When they open "Send"', [tap(text('Send'))]],
      ['When the user opens "Send"', [tap(text('Send'))]],
      ['When they open the "Send" tab', [tap(text('Send'))]],
      ['When the user opens the "Send" tab', [tap(text('Send'))]],
      ['When I open "Settings" and tap "Help"', [tap(a11y('Settings')), tap(text('Help'))]],
      ['When I open the app', [launch({ clearState: false, stopApp: true })]],
      ['When I restart the app', [launch({ clearState: false, stopApp: true })]],
      ['When I background and return to the app', [background(), launch({ clearState: false })]],
      ['Given no connection', [setNetwork(false)]],
      ['When I go offline', [setNetwork(false)]],
      ['When I go back online', [setNetwork(true)]],
      ['When the connection drops', [setNetwork(false)]],
      ['When the connection returns', [setNetwork(true)]],
      [
        'When the connection returns and the user taps "Try again"',
        [setNetwork(true), tap(text('Try again'))],
      ],
      ['Then I see text starting with "Try"', [expectVisible(textStartsWith('Try'))]],
      [
        'Then I see text containing "Satoshi"',
        [expectVisible(dynamicTextMatches('[\\s\\S]*Satoshi[\\s\\S]*'))],
      ],
      ['Then I see the "Settings" icon', [expectVisible(a11y('Settings'))]],
      ['Then I do not see "Help"', [expectNotVisible(text('Help'))]],
      ['Then I do not see text "hidden"', [expectNotVisible(dynamicText('hidden'))]],
      ['Then I do not see text starting with "Try"', [expectNotVisible(textStartsWith('Try'))]],
      ['Then there is no "Help"', [expectNotVisible(text('Help'))]],
      ['Then there is no "Help" row', [expectNotVisible(text('Help'))]],
      ['Then there is no "Help" button', [expectNotVisible(text('Help'))]],
      ['Then no "Help" button is shown', [expectNotVisible(text('Help'))]],
      ['Then there is no "Help" group', [expectNotVisible(text('Help'))]],
      ['Then "Continue" is enabled', [expectEnabled(text('Continue'))]],
      ['Then the "Continue" button is enabled', [expectEnabled(text('Continue'))]],
      ['Then the "Continue" button is disabled', [expectDisabled(text('Continue'))]],
      ['Then the button reads "Continue" and is disabled', [expectDisabled(text('Continue'))]],
      ['Then "Dollar" is below "Bitcoin"', [expectBelow(text('Dollar'), text('Bitcoin'))]],
      [
        'Then the top row shows "Bitcoin" and the bottom row shows "Dollar"',
        [expectVisible(text('Bitcoin')), expectBelow(text('Dollar'), text('Bitcoin'))],
      ],
      [
        'Then the top row shows text "100" and the bottom row shows text "200"',
        [expectVisible(dynamicText('100')), expectBelow(dynamicText('200'), dynamicText('100'))],
      ],
      [
        'Then the "Notifications" screen opens with the "Payments", "Security" and "Marketing" switches',
        [
          expectVisible(text('Notifications')),
          expectSwitch(text('Payments')),
          expectSwitch(text('Security')),
          expectSwitch(text('Marketing')),
        ],
      ],
    ];

    for (const [line, expected] of cases) {
      assert.deepEqual(await steps.actions(line), expected, line);
    }
  });

  it('declines unknown swipe directions', async () => {
    assert.equal((await steps.resolve('When I swipe diagonally')).kind, 'pending');
    assert.equal((await steps.resolve('When I swipe diagonally on "Send"')).kind, 'pending');
  });
});

describe('scenarioPreconditions', () => {
  it('builds Given definitions from a plain-English phrase-to-key map', async () => {
    const defs = scenarioPreconditions(
      {
        'the backend is offline': 'api:offline',
        'the wallet is empty': 'wallet:empty',
      },
      (key, { namespace }) => [
        runFixture('account', { devScenario: key, namespace: namespace ?? '' }),
      ],
    );
    const tester = stepTester(defs, i18nStringCatalog(STRINGS));
    assert.deepEqual(await tester.actions('Given the backend is offline', 'custodial'), [
      runFixture('account', { devScenario: 'api:offline', namespace: 'custodial' }),
    ]);
    assert.deepEqual(await tester.actions('Given the wallet is empty'), [
      runFixture('account', { devScenario: 'wallet:empty', namespace: '' }),
    ]);
  });
});
