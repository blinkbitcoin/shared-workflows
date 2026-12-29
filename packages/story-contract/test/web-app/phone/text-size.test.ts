import textSize from '../../../src/web-app/phone/text-size.ts';

/** jsdom lays nothing out, so the box is given, and what was asked of it is kept. */
let asked: CSSStyleDeclaration;
let box = { width: 100, height: 40 };
beforeEach(() => {
  box = { width: 100, height: 40 };
  jest.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement,
  ) {
    asked = this.style;
    return box as DOMRect;
  });
});
afterEach(() => jest.restoreAllMocks());

it('measures a text as the page would draw it, and leaves nothing behind', async () => {
  const size = await textSize.measure({
    text: 'two lines',
    fontSize: 16,
    fontFamily: 'Lato',
    fontWeight: '700',
    width: 120,
    lineHeight: 20,
  });
  expect(size).toEqual({ width: 100, height: 40, lineCount: 2 });
  expect([asked.fontSize, asked.fontFamily, asked.maxWidth, asked.lineHeight]).toEqual([
    '16px',
    'Lato',
    '120px',
    '20px',
  ]);
  expect(document.body.childElementCount).toBe(0);
});

it('takes Android’s font at its usual size, and never says less than one line', async () => {
  box = { width: 0, height: 0 };
  expect(await textSize.measure({})).toEqual({ width: 0, height: 0, lineCount: 1 });
  expect([asked.fontSize, asked.fontFamily]).toEqual(['14px', 'Roboto, sans-serif']);
});

it('gives the height of each of several texts', async () => {
  expect(await textSize.flatHeights({ text: ['a', 'b'], fontSize: 12 })).toEqual([40, 40]);
  expect(await textSize.flatHeights({})).toEqual([]);
});
