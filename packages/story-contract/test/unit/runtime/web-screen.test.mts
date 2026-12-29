import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { describe, it } from 'node:test';
import type { ScreenNode } from '../../../src/domain/web-screen.mts';
import { element, type FakeElement, fakePage } from '../../support/fake-page.mts';

const require = createRequire(import.meta.url);
const FILE = '../../../runtime/web-screen.cjs';

type Page = ReturnType<typeof fakePage>;
type Reader = {
  readScreen(page: Page): ScreenNode[];
  loading(page: Page): boolean;
  focusFirstField(page: Page): void;
  clicked(page: Page, most: number): Promise<void>;
};
const reader = require(FILE) as Reader;

const read = (...children: FakeElement[]) => reader.readScreen(fakePage(...children));
const textsOf = (...children: FakeElement[]) => read(...children).map(({ texts }) => texts);
const ids = (nodes: ScreenNode[]) => nodes.map(({ id, checked }) => [id, checked]);
const LABEL = { 'aria-label': 'Dark mode' };
const SWITCH = { role: 'switch' };
const WHITE = { backgroundColor: 'rgb(255, 255, 255)' };

type Place = [x: number, y: number, width: number, height: number];

const over = (at: Place, style = WHITE) => element({ at, style });
const message = () => element({ at: [0, 0, 390, 60], style: WHITE, attributes: { role: 'alert' } });
const spinner = (at: Place) => element({ at, attributes: { role: 'progressbar' } });

describe('readScreen: what an element is', () => {
  it('reads a text with where it is and what it can do', () => {
    const [node] = read(element({ text: 'Send', at: [10.4, 20.6, 50, 30] }));
    assert.deepEqual(node, {
      texts: ['Send'],
      id: '',
      box: { x: 10, y: 21, width: 50, height: 30 },
      at: { x: 35.4, y: 35.6 },
      clickable: false,
      enabled: true,
      checked: null,
      within: [],
    });
  });

  it('reads a label, a hint and what is typed, and leaves out what says nothing', () => {
    const field = element({
      tag: 'INPUT',
      attributes: { 'aria-label': 'Amount', placeholder: '0 SAT' },
      value: '100',
    });
    assert.deepEqual(textsOf(field, element({}), element({ text: '  ' })), [
      ['Amount', '0 SAT', '100'],
    ]);
  });

  it('reads no value of a checkbox, and of a password only how long it is', () => {
    const box = (type: string) => element({ tag: 'INPUT', type, value: 'on', attributes: LABEL });
    const pin = element({ tag: 'INPUT', type: 'password', value: '1234', attributes: LABEL });
    assert.deepEqual(textsOf(box('checkbox'), box('radio'), pin), [
      ['Dark mode'],
      ['Dark mode'],
      ['Dark mode', '••••'],
    ]);
  });

  it('gives a switch the id of the box it is drawn in, as react-native-web draws one', () => {
    const drawn = (...more: FakeElement[]) => {
      const control = element({
        tag: 'INPUT',
        type: 'checkbox',
        checked: true,
        attributes: SWITCH,
      });
      return read(element({ attributes: { 'data-testid': 'dark' }, children: [...more, control] }));
    };
    assert.deepEqual(ids(drawn(element({}))), [
      ['dark', null],
      ['dark', true],
    ]);
    // A row that says something, or holds two, has an id of its own.
    assert.deepEqual(ids(drawn(element({ text: 'Dark mode' }))).at(-1), ['', true]);
    assert.deepEqual(ids(drawn(element({ tag: 'INPUT', type: 'text' }))).at(-1), ['', true]);
    const own = element({
      tag: 'INPUT',
      type: 'checkbox',
      checked: false,
      attributes: { ...SWITCH, 'data-testid': 'own' },
    });
    assert.deepEqual(ids(read(element({ children: [own] }))), [['own', false]]);
  });

  it('reads a text once, whole, and a drawing’s own texts not at all', () => {
    const paragraph = element({
      attributes: { dir: 'auto' },
      children: [element({ tag: 'SPAN', text: 'one ' }), element({ tag: 'SPAN', text: 'two' })],
    });
    const drawing = element({ tag: 'svg', children: [element({ tag: 'text', text: 'axis' })] });
    assert.deepEqual(textsOf(paragraph, drawing), [['one two']]);
  });

  it('has no place for an element that draws no box of its own', () => {
    const [node] = read(
      element({ text: 'Send', at: [0, 0, 0, 0], style: { display: 'contents' } }),
    );
    assert.deepEqual([node?.texts, node?.at], [['Send'], null]);
  });

  it('reads a link in a sentence by itself too, on its first line, as Android lists it', () => {
    const link = element({
      tag: 'SPAN',
      text: 'the fees',
      attributes: { role: 'link' },
      at: [0, 0, 100, 40],
      lines: [
        [60, 0, 40, 20],
        [0, 20, 20, 20],
      ],
    });
    const sentence = element({
      attributes: { dir: 'auto' },
      at: [0, 0, 100, 40],
      children: [element({ tag: 'SPAN', text: 'I agree to ' }), link],
    });
    assert.deepEqual(
      read(sentence).map(({ texts, at, clickable }) => ({ texts, at, clickable })),
      [
        { texts: ['I agree to the fees'], at: { x: 50, y: 20 }, clickable: false },
        { texts: ['the fees'], at: { x: 80, y: 10 }, clickable: true },
      ],
    );
  });

  it('lists an element with an id, and says what it is within', () => {
    const inner = element({ text: 'Pay' });
    const button = element({
      attributes: { 'data-testid': 'pay', role: 'button' },
      children: [inner],
    });
    const nodes = read(element({ children: [button] }));
    assert.deepEqual(
      nodes.map(({ id, clickable, within }) => ({ id, clickable, within })),
      [
        { id: 'pay', clickable: true, within: [] },
        { id: '', clickable: false, within: [0] },
      ],
    );
  });

  it('knows a control by its cursor, and one that is off by what is around it', () => {
    const link = element({ text: 'More', style: { cursor: 'pointer' } });
    const off = element({ attributes: { 'aria-disabled': 'true' }, children: [link] });
    const [node] = read(off);
    assert.equal(node?.clickable, true);
    assert.equal(node?.enabled, false);
  });

  it('reads the state of a switch, the browser’s own or a drawn one', () => {
    const role = { role: 'switch' };
    const nodes = read(
      element({ tag: 'INPUT', attributes: role, checked: true, style: { opacity: '0' } }),
      element({ attributes: { ...role, 'aria-checked': 'true' } }),
      element({ attributes: { ...role, 'aria-checked': 'false' } }),
    );
    assert.deepEqual(
      nodes.map(({ checked }) => checked),
      [true, true, false],
    );
  });
});

describe('readScreen: what is seen', () => {
  it('passes over what nobody sees, and what stands for the phone', () => {
    const text = 'x';
    assert.deepEqual(
      textsOf(
        element({ text, style: { display: 'none' } }),
        element({ text, style: { opacity: '0' } }),
        element({ text, attributes: { 'aria-hidden': 'true' } }),
        element({ text, attributes: { 'data-story-ignore': '' } }),
      ),
      [],
    );
  });

  it('reaches an element at the first point nothing covers', () => {
    const row = element({ text: 'Row', at: [0, 0, 100, 20] });
    const reached = (...covers: FakeElement[]) => read(row, ...covers)[0]?.at;
    assert.deepEqual(reached(), { x: 50, y: 10 });
    assert.deepEqual(reached(over([40, 0, 60, 20])), { x: 25, y: 10 });
    assert.equal(reached(over([0, 0, 100, 20])), null);
    assert.deepEqual(reached(over([0, 0, 100, 20], { backgroundColor: 'transparent' })), {
      x: 50,
      y: 10,
    });
    assert.deepEqual(reached(over([0, 0, 100, 20], { backgroundColor: 'rgba(0, 0, 0, 0)' })), {
      x: 50,
      y: 10,
    });
    // No blue in a colour is not the same as nothing to see.
    for (const backgroundColor of ['rgb(0, 0, 0)', 'rgb(255, 255, 0)', 'rgba(0, 0, 0, 0.5)'])
      assert.equal(reached(over([0, 0, 100, 20], { backgroundColor })), null, backgroundColor);
    const shaded = {
      backgroundColor: 'transparent',
      backgroundImage: 'linear-gradient(red, blue)',
    };
    assert.equal(reached(over([0, 0, 100, 20], shaded)), null);
    assert.equal(reached(element({ tag: 'IMG', at: [0, 0, 100, 20] })), null);
  });

  it('looks through what stands for the phone', () => {
    const keys = element({ attributes: { 'data-story-ignore': '' }, style: WHITE });
    assert.deepEqual(read(element({ text: 'Under' }), keys)[0]?.at, { x: 50, y: 10 });
  });

  it('finds no point on what is off the screen, or has no size', () => {
    const off = (at: [number, number, number, number]) => read(element({ text: 'x', at }))[0]?.at;
    assert.equal(off([0, 300, 100, 20]), null);
    assert.equal(off([-200, 0, 100, 20]), null);
    assert.equal(off([0, -100, 100, 20]), null);
    assert.equal(off([200, 0, 100, 20]), null);
    assert.equal(off([0, 0, 0, 20]), null);
    assert.equal(read(element({ text: 'x', clipped: true }))[0]?.at, null);
  });

  it('sees an element that lets touches through, and leaves its style as it was', () => {
    const label = element({ text: 'Label', style: { pointerEvents: 'none' } });
    assert.deepEqual(read(label)[0]?.at, { x: 50, y: 10 });
    assert.deepEqual(label.set, ['auto important', 'none']);
  });

  it('reads the last window over the app alone', () => {
    const attributes = { role: 'dialog', 'aria-modal': 'true' };
    const app = element({ text: 'Home' });
    const first = element({ attributes, children: [element({ text: 'First' })] });
    const second = element({ attributes, children: [element({ text: 'Second' })] });
    const closed = element({ attributes, style: { display: 'none' } });
    assert.deepEqual(textsOf(app, first, second, closed), [['Second']]);
  });
});

describe('loading', () => {
  it('is so while a spinner is seen', () => {
    assert.equal(reader.loading(fakePage()), false);
    assert.equal(reader.loading(fakePage(spinner([40, 40, 20, 20]))), true);
    assert.equal(reader.loading(fakePage(spinner([40, 400, 20, 20]))), false);
    assert.equal(reader.loading(fakePage(spinner([40, 40, 0, 0]))), false);
    const cover = element({ at: [0, 0, 100, 200], style: WHITE });
    assert.equal(reader.loading(fakePage(spinner([40, 40, 20, 20]), cover)), false);
  });
});

describe('focusFirstField', () => {
  it('gives the focus to the first field that takes text', () => {
    const fields = [
      element({ tag: 'INPUT', attributes: { role: 'switch' } }),
      element({ tag: 'INPUT', attributes: { disabled: '' } }),
      element({ tag: 'INPUT', style: { display: 'none' } }),
      element({ tag: 'TEXTAREA' }),
      element({ tag: 'INPUT' }),
    ];
    reader.focusFirstField(fakePage(...fields));
    assert.deepEqual(
      fields.map(({ focused }) => focused),
      [false, false, false, true, false],
    );
    reader.focusFirstField(fakePage());
  });
});

describe('clicked', () => {
  it('answers once the page has dealt with the click', async () => {
    const page = fakePage();
    const answered = reader.clicked(page, 600);
    page.click();
    page.pass(0);
    await answered;
  });

  it('answers when no click came in time', async () => {
    const page = fakePage();
    const answered = reader.clicked(page, 600);
    page.pass(600);
    await answered;
  });
});

describe('in a page', () => {
  it('puts its functions on the window', async () => {
    const page = Object.assign(fakePage(element({ text: 'Home' }), element({ tag: 'INPUT' })), {});
    const world = globalThis as { window?: unknown };
    world.window = page;
    delete require.cache[require.resolve(FILE)];
    require(FILE);
    const put = page as unknown as {
      storyContractScreen(): ScreenNode[];
      storyContractLoading(): boolean;
      storyContractFocus(): void;
      storyContractClicked(most: number): Promise<void>;
    };
    assert.deepEqual(put.storyContractScreen()[0]?.texts, ['Home']);
    assert.equal(put.storyContractLoading(), false);
    put.storyContractFocus();
    assert.equal(page.document.body.children[1]?.focused, true);
    const answered = put.storyContractClicked(1);
    page.pass(1);
    await answered;
    delete world.window;
  });
});

describe('readScreen: what a message covers for a moment', () => {
  const at: Place = [0, 0, 100, 20];
  const behind = (...onTop: FakeElement[]) =>
    read(element({ text: 'Paste', at }), ...onTop).map((node) => node.behindMessage ?? false);

  it('is marked, when the message is all that covers it', () => {
    assert.deepEqual(behind(message()), [true]);
    assert.deepEqual(behind(), [false]);
    assert.deepEqual(behind(over([0, 0, 390, 60])), [false]);
    assert.deepEqual(behind(over([0, 0, 390, 60]), message()), [false]);
  });

  it('is not what is out of the window', () => {
    assert.deepEqual(
      read(element({ text: 'Paste', at: [0, 5000, 100, 20] }), message())[0]?.behindMessage,
      undefined,
    );
  });
});
