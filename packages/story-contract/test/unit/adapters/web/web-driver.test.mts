import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { GONE_MS, SHOW_MS, START_MS, WebDriver } from '../../../../src/adapters/web/web-driver.mts';
import type { WebTarget } from '../../../../src/domain/web-screen.mts';
import { FakePhone, nodeOf, textNode } from '../../../support/web-phone.mts';

const text = (value: string): WebTarget => ({ by: 'text', value });
const id = (value: string): WebTarget => ({ by: 'id', value });
const at = (y: number) => ({ box: { x: 0, y, width: 100, height: 20 } });

/** A list longer than the screen: scrolling moves its rows, as far as it goes. */
const listPhone = (rows: Readonly<Record<string, number>>, length: number, start = 0) => {
  let top = start;
  const phone = new FakePhone(() =>
    Object.entries(rows).map(([row, y]) => {
      const seen = y - top >= 0 && y - top < 1000;
      return textNode(row, { ...at(y - top), ...(seen ? {} : { at: null }) });
    }),
  );
  const { scroll } = phone;
  phone.scroll = async (by) => {
    top = Math.min(Math.max(top + by, 0), length - 1000);
    await scroll(by);
  };
  return phone;
};

describe('WebDriver: waiting', () => {
  it('waits for the target, longest after the app opened', async () => {
    const phone = new FakePhone(({ now }) => (now >= START_MS - 100 ? [textNode('Home')] : []));
    const driver = new WebDriver(phone);
    await driver.open(true);
    assert.deepEqual((await driver.show(text('Home'))).texts, ['Home']);
    assert.ok(phone.did('open cleared'));

    phone.draw = () => [textNode('Settings')];
    const before = phone.now;
    await assert.rejects(driver.show(text('Send')), {
      code: 'red',
      message: '"Send" is not on screen; on screen: Settings',
    });
    assert.equal(phone.now - before, SHOW_MS);
  });

  it('names an id with a hash', async () => {
    const driver = new WebDriver(new FakePhone());
    await assert.rejects(driver.show({ by: 'id', value: 'pay' }, 0), /^.*#pay is not on screen/);
  });

  it('settles when two looks are the same and nothing is asked for, or in the end anyway', async () => {
    const phone = new FakePhone(({ now }) => [textNode(now < 300 ? `at ${now}` : 'still')]);
    const driver = new WebDriver(phone);
    await driver.settle();
    assert.equal(phone.now, 400);
    phone.busyUntil = 1000;
    await driver.settle();
    assert.equal(phone.now, 1000);
    phone.draw = ({ now }) => [textNode(String(now))];
    await driver.settle();
    assert.equal(phone.now, 6000);
  });

  it('types, or erases, once the app has answered the tap before it', async () => {
    const phone = new FakePhone();
    const driver = new WebDriver(phone);
    phone.busyUntil = 1000;
    phone.type = async () => void phone.done.push(`typed at ${phone.now >= 1000}`);
    phone.erase = async () => void phone.done.push(`erased at ${phone.now >= 2000}`);
    await driver.type('123');
    phone.busyUntil = 2000;
    await driver.type('');
    assert.deepEqual(phone.done, ['typed at true', 'erased at true']);
  });

  it('keeps an element the app takes away while the screen settles', async () => {
    const phone = new FakePhone(({ now }) => (now < 50 ? [textNode('Code')] : [textNode('Next')]));
    const driver = new WebDriver(phone);
    assert.deepEqual((await driver.steady(text('Code'))).texts, ['Code']);
    assert.deepEqual((await driver.steady(text('Next'))).texts, ['Next']);
  });

  it('says nothing is absent from a screen with nothing on it', async () => {
    const phone = new FakePhone();
    const driver = new WebDriver(phone);
    await assert.rejects(driver.absent(text('Loading')), {
      code: 'red',
      message: /nothing is on screen, so "Loading" cannot be told absent/,
    });
    assert.ok(phone.now >= 60_000, `the first look waits for the app to start: ${phone.now}`);
    phone.draw = ({ now }) => (now < 90_000 ? [] : [textNode('Home')]);
    await driver.absent(text('Loading'));
  });

  it('gives what is to be absent time to go', async () => {
    const phone = new FakePhone(({ now }) => (now < 1000 ? [textNode('Loading')] : []));
    const driver = new WebDriver(phone);
    await driver.absent(text('Loading'));
    phone.draw = () => [textNode('Loading')];
    const before = phone.now;
    await assert.rejects(driver.absent(text('Loading')), /"Loading" is still on screen/);
    assert.ok(phone.now - before >= GONE_MS);
  });

  it('takes what only a message covers for still there', async () => {
    const phone = new FakePhone([
      textNode('Error', { at: null, behindMessage: true }),
      textNode('Saved'),
    ]);
    const driver = new WebDriver(phone);
    await assert.rejects(driver.absent(text('Error')), /"Error" is still on screen/);
    phone.draw = ({ now }) => [
      now < 10_000 ? textNode('Error', { at: null, behindMessage: true }) : textNode('Home'),
    ];
    await driver.absent(text('Error'));
  });

  it('still waits for the app to start after a look that found nothing', async () => {
    const phone = new FakePhone([textNode('Splash')]);
    const driver = new WebDriver(phone);
    await assert.rejects(driver.show(text('Home'), 0));
    phone.draw = ({ now }) => [textNode(now < 40_000 ? 'Splash' : 'Home')];
    await driver.show(text('Home'));
  });

  it('warns once of a text found only in another case', async () => {
    const driver = new WebDriver(new FakePhone([textNode('SEND')]));
    await driver.show(text('Send'));
    await driver.show(text('Send'));
    assert.deepEqual(driver.warnings(), [
      'Send is on screen only in another case: matched ignoring case',
    ]);
  });
});

describe('WebDriver: touching and checking', () => {
  it('waits for a message to go from over the target, though another reads the same', async () => {
    const below = textNode('Paste', { box: { x: 0, y: 800, width: 100, height: 20 } });
    const phone = new FakePhone(({ now }) => [
      textNode('Paste', now < 3000 ? { at: null, behindMessage: true } : {}),
      below,
    ]);
    await new WebDriver(phone).tap({ by: 'text', value: 'Paste' });
    assert.deepEqual(phone.done, ['touch 50,410']);
  });

  it('taps a target where a touch reaches it', async () => {
    const phone = new FakePhone([textNode('Send')]);
    const driver = new WebDriver(phone);
    await driver.tap(text('Send'));
    await driver.touch(nodeOf({ at: null }));
    assert.deepEqual(phone.done, ['touch 50,410']);
  });

  it('finds the target below the anchor', async () => {
    const driver = new WebDriver(
      new FakePhone([
        textNode('Edit', at(100)),
        textNode('Name', at(200)),
        textNode('Edit', at(300)),
      ]),
    );
    assert.equal((await driver.below(text('Edit'), text('Name'))).box.y, 300);
    await assert.rejects(
      driver.below(text('Name'), text('Name')),
      /"Name" is not below "Name"; on screen: Edit \| Name/,
    );
  });

  it('checks whether an element is enabled', async () => {
    const driver = new WebDriver(new FakePhone([textNode('Next', { enabled: false })]));
    await driver.expectEnabled(text('Next'), false);
    await assert.rejects(driver.expectEnabled(text('Next'), true), /"Next" is not enabled/);
    await assert.rejects(driver.expectEnabled(text('Back'), false), /"Back" is not disabled/);
  });

  it('finds a switch by its id, in its own case alone', async () => {
    const driver = new WebDriver(
      new FakePhone([nodeOf({ id: 'dark' }), nodeOf({ id: 'dark', checked: true, within: [0] })]),
    );
    await driver.expectSwitch(id('dark'), true);
    await assert.rejects(driver.show(id('Dark')), /#Dark is not on screen/);
    assert.deepEqual(driver.warnings(), []);
  });

  it('checks the state of a switch', async () => {
    const driver = new WebDriver(new FakePhone([textNode('Dark mode', { checked: true })]));
    await driver.expectSwitch(text('Dark mode'), true);
    await driver.expectSwitch(text('Dark mode'), null);
    await assert.rejects(driver.expectSwitch(text('Dark mode'), false), /"Dark mode" is not off/);
    await assert.rejects(driver.expectSwitch(text('Sounds'), true), /"Sounds" is not on;/);
    await assert.rejects(driver.expectSwitch(text('Sounds'), null), /"Sounds" is not on screen/);
  });
});

describe('WebDriver: moving', () => {
  it('scrolls a part of the screen', async () => {
    const phone = new FakePhone();
    const driver = new WebDriver(phone);
    await driver.scroll();
    await driver.scroll(-1);
    assert.deepEqual(phone.done, ['scroll 350', 'scroll -350']);
  });

  it('leaves a target that is far enough into the screen where it is, as Maestro does', async () => {
    const early = new FakePhone([textNode('Theme', at(20))]);
    const late = new FakePhone([textNode('Theme', at(980))]);
    await new WebDriver(early).scrollTo(text('Theme'));
    await new WebDriver(late).scrollTo(text('Theme'), 'up');
    assert.deepEqual([...early.done, ...late.done], []);
  });

  it('takes a target that stays at the edge however far the list goes', async () => {
    const phone = new FakePhone(({ done }) => [
      textNode(`row ${done.length}`),
      textNode('Continue', at(950)),
    ]);
    await new WebDriver(phone).scrollTo(text('Continue'));
    assert.equal(phone.done.length, 5);
  });

  it('brings a target that shows at the edge further in, for what comes after it', async () => {
    const phone = listPhone({ Theme: 900 }, 3000);
    const driver = new WebDriver(phone);
    await driver.scrollTo(text('Theme'));
    assert.equal((await driver.show(text('Theme'))).box.y, 490);
  });

  it('scrolls until the target is well inside the screen', async () => {
    const phone = listPhone({ Account: 100, Theme: 1950 }, 3000);
    const driver = new WebDriver(phone);
    await driver.scrollTo(text('Theme'));
    const { box } = await driver.show(text('Theme'));
    assert.ok(box.y < 690, `at ${box.y}`);
  });

  it('takes a target the end of the list keeps near the edge', async () => {
    const phone = listPhone({ Version: 1960 }, 2000);
    const driver = new WebDriver(phone);
    await driver.scrollTo(text('Version'));
    assert.equal((await driver.show(text('Version'))).box.y, 960);
  });

  it('looks the other way when the target is behind', async () => {
    const down = new WebDriver(listPhone({ Account: 100, Other: 2900 }, 3000, 2000));
    await down.scrollTo(text('Account'));
    const up = new WebDriver(listPhone({ Account: 100, Other: 2900 }, 3000));
    await up.scrollTo(text('Other'), 'up');
    await assert.rejects(up.scrollTo(text('Lost')), /"Lost" was not reached by scrolling down/);
  });

  it('swipes where a phone does, or from the target', async () => {
    const phone = new FakePhone([textNode('Card'), textNode('Hidden', { at: null })]);
    const driver = new WebDriver(phone);
    for (const way of ['up', 'down', 'left', 'right'] as const) await driver.swipe(null, way);
    await driver.swipe(text('Card'), 'left');
    assert.deepEqual(phone.done, [
      'drag 50,500 to 50,100',
      'drag 50,200 to 50,900',
      'drag 90,500 to 10,500',
      'drag 10,500 to 90,500',
      'drag 50,410 to 10,410',
    ]);
  });
});
