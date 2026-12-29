// story-contract's reader of a web page, put into the page by a run in a browser
// (src/adapters/web/playwright-phone.mts): what is on screen as plain data, one entry per
// element with a text, a label, a hint, an id or a switch. What an entry means to a story is
// decided outside the page, in src/domain/web-screen.mts, which has its type (ScreenNode).
//
// It runs in the page as it is, so it takes the page as an argument, and is tested so.

'use strict';

/** Where an element is looked at, as parts of its width and height: its middle first. */
const POINTS = [
  [0.5, 0.5],
  [0.25, 0.5],
  [0.75, 0.5],
  [0.5, 0.2],
  [0.5, 0.8],
];

/** What the app under test drew to stand for the phone (a keyboard), which is not the app's. */
const NOT_THE_APP = '[data-story-ignore]';
/** What the app says for a moment, over what is on screen. */
const MESSAGE = '[role="alert"]';
const CHECKABLE = '[role="switch"],[role="checkbox"],[role="radio"]';
const CONTROL = 'input,textarea,button,[role="button"],[role="link"],[role="tab"],[role="switch"]';
const PICTURES = new Set(['IMG', 'CANVAS', 'VIDEO', 'INPUT', 'TEXTAREA', 'path', 'rect', 'circle']);

/** Only a colour with an alpha says how much is seen through it: `rgb(0, 0, 0)` is black. */
const transparent = (color) =>
  color === 'transparent' || /^rgba\(.*,\s*0(?:\.0\d*)?\)$/.test(color);

/** Whether the element itself draws anything that hides what is under it. */
const covers = (page, element) => {
  if (PICTURES.has(element.tagName)) return true;
  const style = page.getComputedStyle(element);
  return !transparent(style.backgroundColor) || style.backgroundImage !== 'none';
};

const inWindow = (page, { x, y }) =>
  x >= 0 && y >= 0 && x < page.innerWidth && y < page.innerHeight;

/** Whether the element is seen in a stack of elements, the top one first. */
const seenIn = (page, element, stack) => {
  for (const top of stack) {
    if (element.contains(top)) return true;
    if (!top.closest(NOT_THE_APP) && covers(page, top)) return false;
  }
  return false;
};

/** Whether the element is what is seen at the point, under nothing that covers it. */
const seenAt = (page, element, { x, y }) =>
  seenIn(page, element, page.document.elementsFromPoint(x, y));

/** Whether an element out of sight is so only until a message over it has gone. */
const behindMessage = (page, element, box) => {
  const stack = page.document.elementsFromPoint(box.x + box.width / 2, box.y + box.height / 2);
  const rest = stack.filter((top) => !top.closest(MESSAGE));
  return rest.length < stack.length && seenIn(page, element, rest);
};

/** The first of the points where the element is seen and a touch reaches it, or null. */
const touchPoint = (page, element, box) => {
  const points = POINTS.map(([across, down]) => ({
    x: box.x + box.width * across,
    y: box.y + box.height * down,
  }));
  return points.find((at) => inWindow(page, at) && seenAt(page, element, at)) ?? null;
};

/** The same for an element that lets touches through, which a look by point passes over. */
const pointOf = (page, element, box) => {
  if (page.getComputedStyle(element).pointerEvents !== 'none')
    return touchPoint(page, element, box);
  const { style } = element;
  const before = [
    style.getPropertyValue('pointer-events'),
    style.getPropertyPriority('pointer-events'),
  ];
  style.setProperty('pointer-events', 'auto', 'important');
  const at = touchPoint(page, element, box);
  style.setProperty('pointer-events', ...before);
  return at;
};

const ownText = (element) =>
  [...element.childNodes].some((child) => child.nodeType === 3 && child.nodeValue.trim() !== '');

const isText = (element) => element.getAttribute('dir') === 'auto' || ownText(element);

/** Whether the element is a link in a sentence, which Android lists by itself as well. */
const isLink = (element) => element.getAttribute('role') === 'link' && isText(element);

/** The browser's own checkbox, which react-native-web draws a switch with. */
const isBox = ({ type }) => type === 'checkbox' || type === 'radio';

/** What is typed in the element: of a password, a dot for each character, as a phone shows. */
const typedIn = (element) => {
  if (isBox(element)) return '';
  return element.type === 'password' ? '•'.repeat(element.value.length) : element.value;
};

/** What the element reads, apart from what the elements in it read by themselves. */
const textsOf = (element, inText) =>
  [
    // biome-ignore lint/performance/useDomNodeTextContent: what is seen, line breaks and all
    (!inText && isText(element)) || isLink(element) ? element.innerText : '',
    element.getAttribute('aria-label'),
    element.getAttribute('placeholder'),
    typedIn(element),
  ].filter((text) => typeof text === 'string' && text.trim() !== '');

const checkedOf = (element) => {
  if (!element.matches(CHECKABLE)) return null;
  return typeof element.checked === 'boolean'
    ? element.checked
    : element.getAttribute('aria-checked') === 'true';
};

const clickable = (page, element) =>
  element.matches(CONTROL) || page.getComputedStyle(element).cursor === 'pointer';

const boxOf = ({ x, y, width, height }) => ({ x, y, width, height });

const rounded = (box) =>
  Object.fromEntries(Object.entries(box).map(([side, value]) => [side, Math.round(value)]));

/** Where the element is; for a text in a sentence, where its first line is. */
const placeOf = (element) => boxOf(element.getClientRects()[0] ?? element.getBoundingClientRect());

/** Whether the element is there to draw one checkbox and says nothing by itself. */
const drawsBox = (element) =>
  element.textContent.trim() === '' && element.querySelectorAll('input').length === 1;

/** The element's id; react-native-web puts a switch's on what it draws the switch in. */
const idOf = (element) => {
  const own = element.getAttribute('data-testid');
  if (own !== null) return own;
  const around = isBox(element) && drawsBox(element.parentElement) ? element.parentElement : null;
  return around?.getAttribute('data-testid') ?? '';
};

const entryOf = (page, element, { texts, within }) => {
  const box = placeOf(element);
  const at = box.width * box.height > 0 ? pointOf(page, element, box) : null;
  return {
    texts,
    id: idOf(element),
    box: rounded(box),
    at,
    clickable: clickable(page, element),
    enabled: element.closest('[aria-disabled="true"],[disabled]') === null,
    checked: checkedOf(element),
    within,
    ...(at === null && behindMessage(page, element, box) ? { behindMessage: true } : {}),
  };
};

/** Whether nobody sees the element or anything in it; a switch draws its own, see-through box. */
const hidden = (page, element) => {
  const style = page.getComputedStyle(element);
  return (
    style.display === 'none' ||
    (Number(style.opacity) < 0.01 && !element.matches(CHECKABLE)) ||
    element.getAttribute('aria-hidden') === 'true' ||
    element.matches(NOT_THE_APP)
  );
};

/** Whether a story could mean the element: it reads something, has an id or is a switch. */
const isListed = (element, texts) =>
  texts.length > 0 || element.hasAttribute('data-testid') || checkedOf(element) !== null;

const visit = (page, element, { entries, within, inText }) => {
  if (hidden(page, element)) return;
  const texts = textsOf(element, inText);
  const listed = isListed(element, texts);
  if (listed) entries.push(entryOf(page, element, { texts, within }));
  const inside = {
    entries,
    within: listed ? [...within, entries.length - 1] : within,
    inText: inText || isText(element),
  };
  // A drawing's own texts are part of the picture, as on a phone.
  if (element.tagName.toLowerCase() === 'svg') return;
  for (const child of element.children) visit(page, child, inside);
};

const shown = (element) => element.getClientRects().length > 0;

/** The last window over the app when there is one, else the page. */
const topOf = (page) =>
  [...page.document.querySelectorAll('[role="dialog"][aria-modal="true"]')].filter(shown).at(-1) ??
  page.document.body;

const readScreen = (page) => {
  const entries = [];
  visit(page, topOf(page), { entries, within: [], inText: false });
  return entries;
};

/** Whether the app says it is at work: a spinner shows in what is on top. */
const loading = (page) =>
  [...topOf(page).querySelectorAll('[role="progressbar"]')].some((spinner) => {
    const box = boxOf(spinner.getBoundingClientRect());
    return box.width * box.height > 0 && pointOf(page, spinner, box) !== null;
  });

/** Gives the first field on screen the focus, as Android does when keys come and none has it. */
const focusFirstField = (page) =>
  [...topOf(page).querySelectorAll('input,textarea')]
    .find((field) => shown(field) && !field.disabled && !field.matches(CHECKABLE))
    ?.focus();

/** Answers after the next click has been dealt with, or after `most` ms when none comes. */
const clicked = (page, most) =>
  new Promise((done) => {
    const heard = () => page.setTimeout(done, 0);
    page.addEventListener('click', heard, { once: true, capture: true });
    page.setTimeout(done, most);
  });

if (typeof module === 'object') module.exports = { clicked, focusFirstField, loading, readScreen };
if (typeof window === 'object') {
  window.storyContractScreen = () => readScreen(window);
  window.storyContractLoading = () => loading(window);
  window.storyContractFocus = () => focusFirstField(window);
  window.storyContractClicked = (most) => clicked(window, most);
}
