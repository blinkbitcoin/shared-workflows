import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Action, Selector } from '../../../src/domain/ir.mts';
import type { JestLists } from '../../../src/domain/jest-config.mts';
import { body, emit, emitAll, text } from '../../support/jest-stories.mts';

const found = (selector: Selector): string => body({ kind: 'tap', target: selector });

/** Every action of a plan, and the call the test makes for it. */
const CALLS: readonly [Action, string][] = [
  [{ kind: 'launch', clearState: true }, 'launch({"clearState":true})'],
  [
    { kind: 'launch', clearState: false, stopApp: false },
    'launch({"clearState":false,"stopApp":false})',
  ],
  [
    { kind: 'runFixture', name: 'account', params: { balance: '10' } },
    'runFixture("account", {"balance":"10"})',
  ],
  [{ kind: 'setDevSwitch', name: 'card', on: true }, 'setDevSwitch("card", true)'],
  [{ kind: 'tap', target: text('Send') }, 'tap({ text: "Send" })'],
  [{ kind: 'expectNotVisible', target: text('Send') }, 'expectNotVisible({ text: "Send" })'],
  [{ kind: 'expectVisible', target: text('Send') }, 'expectVisible({ text: "Send" })'],
  [
    { kind: 'expectBelow', target: text('Fee'), anchor: text('Amount') },
    'expectBelow({ text: "Fee" }, { text: "Amount" })',
  ],
  [
    { kind: 'expectEnabled', target: text('Next'), enabled: false },
    'expectEnabled({ text: "Next" }, false)',
  ],
  [{ kind: 'expectSwitch', target: text('PIN'), on: null }, 'expectSwitch({ text: "PIN" }, null)'],
  [{ kind: 'type', text: 'a "b"', target: null }, 'type("a \\"b\\"", null)'],
  [{ kind: 'type', text: '5', target: text('Amount') }, 'type("5", { text: "Amount" })'],
  [{ kind: 'scroll', until: text('Fee') }, 'scroll({ text: "Fee" })'],
  [{ kind: 'scroll', until: null, direction: 'up' }, 'scroll(null, "up")'],
  [{ kind: 'swipe', from: null, direction: 'left' }, 'swipe(null, "left")'],
  [{ kind: 'wait', ms: 1500 }, 'wait(1500)'],
  [{ kind: 'openLink', url: 'shop://x' }, 'openLink("shop://x")'],
  [{ kind: 'setNetwork', online: false }, 'setNetwork({"online":false})'],
  [{ kind: 'back' }, 'back()'],
  [{ kind: 'background' }, 'background()'],
  [{ kind: 'hideKeyboard' }, 'hideKeyboard()'],
];

describe('jestSteps: every action', () => {
  for (const [action, call] of CALLS)
    it(`writes ${JSON.stringify(action)}`, () => {
      assert.equal(body(action), `  await app.${call};`);
    });

  it('gives the first check after a start as long as a start takes, and no other check', () => {
    const seen: Action = { kind: 'expectVisible', target: text('Balances') };
    assert.equal(
      body({ kind: 'launch', clearState: true }, seen, seen),
      [
        '  await app.launch({"clearState":true});',
        '  await app.expectVisible({ text: "Balances" }, START_MS);',
        '  await app.expectVisible({ text: "Balances" });',
      ].join('\n'),
    );
  });

  it('puts what a switch asks for inside the switch, however deep', () => {
    const inner: Action = {
      kind: 'setSwitch',
      target: text('Sure'),
      on: false,
      after: [{ kind: 'back' }],
    };
    assert.equal(
      body({
        kind: 'setSwitch',
        target: text('PIN'),
        on: true,
        after: [{ kind: 'tap', target: text('OK') }, inner],
      }),
      `  await app.setSwitch({ text: "PIN" }, true, async () => {
    await app.tap({ text: "OK" });
    await app.setSwitch({ text: "Sure" }, false, async () => {
      await app.back();
    });
  });`,
    );
  });

  it('writes a switch that asks for nothing', () => {
    assert.equal(
      body({ kind: 'setSwitch', target: text('PIN'), on: true }),
      '  await app.setSwitch({ text: "PIN" }, true, async () => {\n\n  });',
    );
  });
});

describe('jestSteps: what an element is found by', () => {
  for (const kind of ['text', 'dynamicText', 'a11yLabel'] as const)
    it(`takes a ${kind} as it reads, special characters and all`, () => {
      assert.equal(
        found({ kind, value: '$5.00 (1%)?' }),
        '  await app.tap({ text: "$5.00 (1%)?" });',
      );
    });

  it('takes the start of a text as a pattern, its own characters escaped', () => {
    assert.equal(
      found({ kind: 'textStartsWith', value: 'Fee (1%)' }),
      `  await app.tap({ pattern: ${JSON.stringify('Fee \\(1%\\).*')} });`,
    );
  });

  for (const kind of ['textMatches', 'dynamicTextMatches'] as const)
    it(`takes a ${kind} as the pattern it is`, () => {
      assert.equal(
        found({ kind, value: '\\d+ sats' }),
        `  await app.tap({ pattern: ${JSON.stringify('\\d+ sats')} });`,
      );
    });

  it('takes an id as an id', () => {
    assert.equal(
      found({ kind: 'testId', value: 'telephoneNumber' }),
      '  await app.tap({ id: "telephoneNumber" });',
    );
  });

  it('fails by name on a design id, which nothing on the screen carries', () => {
    assert.throws(
      () => found({ kind: 'designId', value: 'send-button' }),
      /an element cannot be found by its designId \("send-button"\)/,
    );
  });
});

const tap = (value: string) => ({ actions: [{ kind: 'tap' as const, target: text(value) }] });

describe('jestSteps: a story an iPhone tells its own way', () => {
  const iphone: JestLists['iphone'] = {
    words: [{ android: 'Google Drive', iphone: 'Apple iCloud' }],
    labels: {
      'send-001': {
        why: 'the greyed row is one element there',
        words: { Dollar: 'Dollar, not available' },
      },
      'send-003': { why: 'it has a label', words: { 'Google Drive': 'Its own' } },
    },
    swipesBack: { 'send-002': 'the swipe is what is blocked' },
    tapsBack: { 'send-004': { why: 'the prompt has a button only', button: 'Cancel' } },
    androidOnly: {},
  };
  const steps = (storyId: string, ...actions: Action[]): string =>
    /async \(app\) => \{\n(.*)\n\}\);\n$/s.exec(emit({ storyId, actions }, { iphone }).text)?.[1] ??
    '';

  it('names a text both ways where the phones differ, and only the whole text', () => {
    assert.equal(
      steps('send-009', { kind: 'tap', target: text('Google Drive') }),
      '  await app.tap({ text: "Google Drive", iphone: "Apple iCloud" });',
    );
    assert.equal(
      steps('send-009', { kind: 'tap', target: text('Google Drive backup') }),
      '  await app.tap({ text: "Google Drive backup" });',
    );
  });

  it('goes back by the button an iPhone has for it, in the story that says so', () => {
    assert.equal(
      steps('send-004', { kind: 'back' }),
      '  // On an iPhone: the prompt has a button only.\n  await app.back({ iphone: { tap: "Cancel" } });',
    );
  });

  it('names what an iPhone reads out where the app gives it a label of its own, in that story', () => {
    assert.equal(
      steps('send-001', { kind: 'tap', target: text('Dollar') }),
      '  // On an iPhone: the greyed row is one element there.\n  await app.tap({ text: "Dollar", iphone: "Dollar, not available" });',
    );
    assert.equal(
      steps('send-009', { kind: 'tap', target: text('Dollar') }),
      '  await app.tap({ text: "Dollar" });',
    );
  });

  it('goes by the label of the story before the word the app has for a thing', () => {
    assert.match(
      steps('send-003', { kind: 'tap', target: text('Google Drive') }),
      /iphone: "Its own"/,
    );
  });

  it('fails on a label for a text the story never names, which would stand there unused', () => {
    assert.throws(
      () => steps('send-001', { kind: 'tap', target: text('Bitcoin') }),
      /contract\.jest\.iphone\.labels: "Dollar" is not a text of send-001/,
    );
  });

  it('needs a label in one scenario of the story, and says why in that one alone', () => {
    const [without, needs] = emitAll([tap('Bitcoin'), tap('Dollar')], { iphone });
    assert.doesNotMatch(without ?? '', /iPhone|iphone/);
    assert.match(needs ?? '', /On an iPhone: the greyed row.*\n.*iphone: "Dollar, not available"/);
  });

  it('leaves the labels of a story alone of which no scenario runs', () => {
    const requirements = [{ kind: 'backend:x', reason: 'why' }];
    assert.match(emit({ requirements }, { iphone }).text, /story\.blocked/);
  });

  it('says why where a story has a reason and no label', () => {
    const only = { ...iphone, labels: { 'send-001': { why: 'it reads anew', words: {} } } };
    assert.match(emit({}, { iphone: only }).text, /\/\/ On an iPhone: it reads anew\.\n/);
  });

  it('goes back by a swipe when that is what the story is about', () => {
    assert.equal(
      steps('send-002', { kind: 'back' }),
      '  // On an iPhone: the swipe is what is blocked.\n  await app.back({ iphone: "swipe" });',
    );
  });
});
