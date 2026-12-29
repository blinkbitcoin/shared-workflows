import type { ReactNode } from 'react';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { PageSettings } from '../../src/domain/web-app.mts';

/** What the page's HTML says about the app: before the first module that reads it. */
export const page = (settings: Partial<PageSettings>): void => {
  Object.assign(globalThis, { storyPage: settings });
};

/** Draws an element in the page; what it returns draws it again, or takes it away. */
export const draw = async (element: ReactNode) => {
  const root = createRoot(document.body.appendChild(document.createElement('div')));
  const again = (next: ReactNode) => act(async () => root.render(next));
  await again(element);
  return { again, remove: () => act(async () => root.unmount()) };
};

/** An element by its test identifier, as react-native-web writes it. */
export const drawn = (id: string): HTMLElement => {
  const found = document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  if (found === null) throw new Error(`nothing drawn with the identifier ${id}`);
  return found;
};

/** Longer than any timer of the page's own that waits for nothing. */
export const soon = (ms = 5) => new Promise((done) => setTimeout(done, ms));

/** A finger, as the browser tells of one. */
export const touch = (target: Element, type: 'touchstart' | 'touchend', points: Point[]) => {
  const touches = points.map(([clientX, clientY]) => ({ clientX, clientY }));
  const event = new Event(type, { bubbles: true, cancelable: true });
  const at =
    type === 'touchstart'
      ? { touches, changedTouches: touches }
      : { touches: [], changedTouches: touches };
  target.dispatchEvent(Object.assign(event, at));
};
type Point = [x: number, y: number];
