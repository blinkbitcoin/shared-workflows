import '../../../src/web-app/page/touch.ts';
import { touch } from '../page.ts';

const heard: string[] = [];
const add = (name: string, inside: Element = document.body): HTMLElement => {
  const made = document.createElement('div');
  made.addEventListener('click', (event) => {
    if (event.target === made) heard.push(name);
  });
  return inside.appendChild(made);
};
const fills = (element: Element) =>
  jest
    .spyOn(element, 'getBoundingClientRect')
    .mockReturnValue({ width: innerWidth, height: innerHeight } as DOMRect);
const down = (on: Element) => on.dispatchEvent(new Event('pointerdown', { bubbles: true }));

beforeEach(() => {
  heard.length = 0;
  document.body.replaceChildren();
});

describe('a click', () => {
  it('that no touch began goes through', () => {
    add('button').click();
    expect(heard).toEqual(['button']);
  });

  it('belongs to what the touch began on, or to what is in or around it', () => {
    const list = add('list');
    const [row, other] = [add('row', list), add('other')];
    down(row);
    for (const element of [row, list, other]) element.click();
    expect(heard).toEqual(['row', 'list']);
    down(list);
    row.click();
    expect(heard).toEqual(['row', 'list', 'row']);
  });

  it('goes through when what the touch began on is gone', () => {
    const [gone, below] = [add('gone'), add('below')];
    down(gone);
    gone.remove();
    below.click();
    expect(heard).toEqual(['below']);
  });
});

describe('a finger that moves before it comes up', () => {
  const backdrop = () => {
    const made = add('backdrop');
    made.style.cursor = 'pointer';
    fills(made);
    return made;
  };
  const swipe = (on: Element, to = 200) => {
    touch(on, 'touchstart', [[100, 100]]);
    touch(on, 'touchend', [[100, to]]);
  };

  it('presses the bare button behind a sheet', () => {
    swipe(backdrop());
    expect(heard).toEqual(['backdrop']);
  });

  it('presses it once: a tap that stays put is the browser’s to click', () => {
    swipe(backdrop(), 105);
    expect(heard).toEqual([]);
  });

  it('presses nothing else: a list, a small button, or one with something in it', () => {
    const plain = add('plain');
    fills(plain);
    const small = add('small');
    small.style.cursor = 'pointer';
    const full = backdrop();
    add('inside', full);
    for (const element of [plain, small, full]) swipe(element);
    expect(heard).toEqual([]);
  });

  it('presses nothing with two fingers, or none', () => {
    const behind = backdrop();
    const two: [number, number][] = [
      [1, 1],
      [2, 2],
    ];
    touch(behind, 'touchstart', two);
    touch(behind, 'touchend', two);
    touch(behind, 'touchstart', []);
    touch(behind, 'touchend', [[1, 200]]);
    touch(behind, 'touchstart', [[1, 1]]);
    touch(behind, 'touchend', []);
    expect(heard).toEqual([]);
  });
});
