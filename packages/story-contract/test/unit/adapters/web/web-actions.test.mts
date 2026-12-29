import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { defaultSelectorStrategy } from '../../../../src/adapters/default-selector-strategy.mts';
import { webActions } from '../../../../src/adapters/web/web-actions.mts';
import { WebDriver } from '../../../../src/adapters/web/web-driver.mts';
import type { Action, Selector } from '../../../../src/domain/ir.mts';
import type { ScreenNode } from '../../../../src/domain/web-screen.mts';
import { FakePhone, textNode } from '../../../support/web-phone.mts';

const text = (value: string): Selector => ({ kind: 'text', value });

const setUp = (screen: readonly ScreenNode[] = []) => {
  const phone = new FakePhone(screen);
  const run = webActions({
    driver: new WebDriver(phone),
    selectors: defaultSelectorStrategy(),
    fixture: async (name, params) => {
      phone.done.push(`fixture ${name} ${JSON.stringify(params)}`);
    },
  });
  /** What the phone was asked to do for the actions. */
  const doing = async (...actions: Action[]): Promise<string[]> => {
    phone.done.length = 0;
    for (const action of actions) await run(action);
    return [...phone.done];
  };
  return { phone, doing };
};

const send = textNode('Send');

describe('webActions', () => {
  it('launches the app: fresh, over again, or back to the front', async () => {
    const { doing } = setUp();
    assert.deepEqual(
      await doing(
        { kind: 'launch', clearState: true },
        { kind: 'launch', clearState: false },
        { kind: 'launch', clearState: false, stopApp: false },
        { kind: 'launch', clearState: true, stopApp: false },
      ),
      ['open cleared', 'open', 'foreground', 'open cleared'],
    );
  });

  it('starts a stopped app that is asked to the front', async () => {
    const phone = new FakePhone();
    const driver = new WebDriver(phone);
    await driver.stop();
    await driver.launch({ clear: false, stop: false });
    await driver.launch({ clear: false, stop: false });
    assert.deepEqual(phone.done, ['stop', 'open', 'foreground']);
  });

  it('taps and types, into the target when there is one', async () => {
    const { doing } = setUp([send]);
    assert.deepEqual(
      await doing(
        { kind: 'tap', target: text('Send') },
        { kind: 'type', text: '100', target: text('Send') },
        { kind: 'type', text: 'more', target: null },
        { kind: 'type', text: '', target: null },
      ),
      ['touch 50,410', 'touch 50,410', 'type 100', 'type more', 'erase'],
    );
  });

  it('checks what is on screen, and fails when it is not so', async () => {
    const under = { box: { x: 0, y: 500, width: 100, height: 20 }, enabled: false };
    const { doing } = setUp([send, textNode('Receive', under)]);
    await doing(
      { kind: 'expectVisible', target: text('Send') },
      { kind: 'expectNotVisible', target: text('Scan') },
      { kind: 'expectBelow', target: text('Receive'), anchor: text('Send') },
      { kind: 'expectEnabled', target: text('Receive'), enabled: false },
    );
    for (const action of [
      { kind: 'expectVisible', target: text('Scan') },
      { kind: 'expectNotVisible', target: text('Send') },
      { kind: 'expectBelow', target: text('Send'), anchor: text('Receive') },
      { kind: 'expectEnabled', target: text('Receive'), enabled: true },
    ] as const)
      await assert.rejects(doing(action), { code: 'red' });
  });

  it('scrolls and swipes, to or from a target when there is one', async () => {
    const { doing } = setUp([send]);
    assert.deepEqual(
      await doing(
        { kind: 'scroll', until: null },
        { kind: 'scroll', until: text('Send'), direction: 'up' },
        { kind: 'swipe', from: null, direction: 'up' },
        { kind: 'swipe', from: text('Send'), direction: 'left' },
      ),
      ['scroll 350', 'drag 50,500 to 50,100', 'drag 50,410 to 10,410'],
    );
    await assert.rejects(
      doing({ kind: 'scroll', until: text('Scan') }),
      /reached by scrolling down/,
    );
  });

  it('sets a switch only when it is in the other state, with what follows the tap', async () => {
    const { phone, doing } = setUp();
    let on = false;
    phone.draw = () => [textNode('Biometrics', { checked: on }), textNode('Allow')];
    phone.touch = async () => {
      on = true;
      phone.done.push('touch');
    };
    const setOn: Action = {
      kind: 'setSwitch',
      target: text('Biometrics'),
      on: true,
      after: [{ kind: 'wait', ms: 10 }, { kind: 'hideKeyboard' }],
    };
    assert.deepEqual(await doing(setOn), ['touch', 'hide keyboard']);
    assert.deepEqual(await doing(setOn), []);
    await doing({ kind: 'expectSwitch', target: text('Biometrics'), on: true });
    phone.touch = async () => {};
    await assert.rejects(
      doing({ kind: 'setSwitch', target: text('Biometrics'), on: false }),
      /the switch "Biometrics" is not off/,
    );
  });

  it('does what the phone does itself', async () => {
    const { phone, doing } = setUp();
    assert.deepEqual(
      await doing(
        { kind: 'setNetwork', online: false },
        { kind: 'back' },
        { kind: 'openLink', url: 'app://pay' },
        { kind: 'background' },
        { kind: 'hideKeyboard' },
      ),
      ['offline', 'back', 'openLink "app://pay"', 'background', 'hide keyboard'],
    );
    const before = phone.now;
    await doing({ kind: 'wait', ms: 2000 });
    assert.equal(phone.now - before, 2000);
  });

  it('runs a fixture, a developer switch being one', async () => {
    const { doing } = setUp();
    assert.deepEqual(
      await doing(
        { kind: 'runFixture', name: 'account', params: { level: '2' } },
        { kind: 'setDevSwitch', name: 'gate', on: true },
      ),
      ['fixture account {"level":"2"}', 'fixture dev-switch {"name":"gate","on":"true"}'],
    );
  });
});
