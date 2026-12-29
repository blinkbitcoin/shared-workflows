import { keyboard } from '../../../src/web-app/drawn/keyboard.ts';
import { soon } from '../page.ts';

const add = (name: 'input' | 'textarea', own: Partial<HTMLInputElement> = {}): HTMLElement =>
  document.body.appendChild(Object.assign<HTMLElement, object>(document.createElement(name), own));
const panel = () => document.querySelector<HTMLElement>('[data-story-ignore="keyboard"]');

type Told = { endCoordinates: { height: number } };
let told: string[];
beforeEach(() => {
  told = [];
  for (const name of ['keyboardWillShow', 'keyboardDidShow', 'keyboardDidHide'])
    keyboard.addListener(name, (event: object) =>
      told.push(`${name} ${(event as Told).endCoordinates.height}`),
    );
});
afterEach(async () => {
  keyboard.dismiss();
  await soon();
  for (const name of ['keyboardWillShow', 'keyboardDidShow', 'keyboardDidHide'])
    keyboard.removeAllListeners(name);
  document.body.replaceChildren();
});

it('is up while a text field has the focus, and tells the app its height', async () => {
  add('input').focus();
  expect([keyboard.isVisible(), panel()?.textContent?.startsWith('qwerty')]).toEqual([true, true]);
  expect(told).toEqual(['keyboardWillShow 258', 'keyboardDidShow 258']);
  keyboard.dismiss();
  await soon();
  expect([keyboard.isVisible(), panel()]).toEqual([false, null]);
  expect(told).toContain('keyboardDidHide 0');
  expect(keyboard.metrics()).toBeUndefined();
  keyboard.scheduleLayoutAnimation();
});

it('stays up from one field to the next, with the keys that one takes', async () => {
  add('textarea').focus();
  add('input', { type: 'tel' }).focus();
  await soon();
  expect(panel()?.textContent).toContain('123');
  expect(document.querySelectorAll('[data-story-ignore]')).toHaveLength(1);
  // jsdom knows no `inputmode`.
  const amount = Object.assign(add('input'), { inputMode: 'decimal' });
  amount.focus();
  expect(panel()?.textContent).toContain('123');
});

it('is not up for a box to tick, nor for a field the app draws its own keys for', () => {
  add('input').focus();
  add('input', { type: 'checkbox' }).focus();
  expect(panel()).toBeNull();
  const own = add('input');
  own.setAttribute('virtualkeyboardpolicy', 'manual');
  own.focus();
  expect(panel()).toBeNull();
});
