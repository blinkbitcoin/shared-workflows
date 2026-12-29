import { escapeRegex } from './text.mts';

/*
 * What a browser shows, as a story reads it: the elements with a text, a label, a hint or an
 * id, where they are and whether they can be seen. The page answers it as plain data
 * (`runtime/web-screen.cjs`) and everything decided about it is decided here, with the
 * meaning Maestro gives the same selector on a phone (`maestro-yaml-emitter`).
 */

export type Point = { readonly x: number; readonly y: number };

export type Box = Point & { readonly width: number; readonly height: number };

export type ScreenNode = {
  /** What the element reads: its text, its label, its hint and what is typed in it. */
  readonly texts: readonly string[];
  readonly id: string;
  readonly box: Box;
  /** A point of it nothing else covers, where a touch reaches it; null when it is out of view. */
  readonly at: Point | null;
  readonly clickable: boolean;
  readonly enabled: boolean;
  /** Whether a switch is on; null for what is not a switch. */
  readonly checked: boolean | null;
  /** The elements around it, by their place in the list. */
  readonly within: readonly number[];
  /** It is out of view only until a message over it has gone. */
  readonly behindMessage?: true;
};

/**
 * What to look for, as a `SelectorStrategy` answers it; or as a Maestro flow names an id
 * (`flowId`), which matches in any case where an `id` is held to its own.
 */
export type WebTarget = {
  readonly by: 'text' | 'label' | 'pattern' | 'id' | 'flowId';
  readonly value: string;
};

export type Matches = {
  /** What a tap goes to first: what takes one, then the rest, each in screen order. */
  readonly nodes: readonly ScreenNode[];
  /** Whether the text is on screen only in another case than the one asked for. */
  readonly caseDiffers: boolean;
};

const spaced = (text: string): string => text.replace(/[\u00a0\u202f\u2007]/g, ' ').trim();

/**
 * Whether the element reads as the target, by Maestro's rules: a line break counts as a space
 * as well, and a pattern also stands for itself, so one with a "(" in it finds that text.
 */
const isMatch = (node: ScreenNode, target: WebTarget, flags: string): boolean => {
  const source = target.by === 'pattern' ? target.value : escapeRegex(spaced(target.value));
  const whole = new RegExp(`^(?:${source})$`, flags);
  const texts = node.texts.map(spaced);
  const lines = texts.map((text) => text.replaceAll('\n', ' '));
  const read = target.by === 'id' || target.by === 'flowId' ? [node.id] : [...texts, ...lines];
  const itself = (text: string) => target.by === 'pattern' && text === target.value;
  return read.some((text) => text !== '' && (whole.test(text) || itself(text)));
};

/** The matches in view, without the ones that only stand around another match. */
const innermost = (nodes: readonly ScreenNode[], target: WebTarget, flags: string) => {
  const indexes = nodes.flatMap((node, index) =>
    node.at !== null && isMatch(node, target, flags) ? [index] : [],
  );
  const around = new Set(indexes.flatMap((index) => (nodes[index] as ScreenNode).within));
  return indexes.filter((index) => !around.has(index)).map((index) => nodes[index] as ScreenNode);
};

const tappableFirst = (nodes: readonly ScreenNode[]): ScreenNode[] => [
  ...nodes.filter((node) => node.clickable),
  ...nodes.filter((node) => !node.clickable),
];

/** Whose case never counts, so that a match says nothing of it. */
const CASE_BLIND: ReadonlySet<WebTarget['by']> = new Set(['pattern', 'flowId']);

/**
 * What is in view and reads as the target: in its own case, or failing that in any, but for an
 * id: one in another case is another element's.
 */
export const matchesOf = (nodes: readonly ScreenNode[], target: WebTarget): Matches => {
  const blind = CASE_BLIND.has(target.by);
  const exact = blind ? [] : innermost(nodes, target, 's');
  if (exact.length > 0 || target.by === 'id')
    return { nodes: tappableFirst(exact), caseDiffers: false };
  const anyCase = tappableFirst(innermost(nodes, target, 'is'));
  return { nodes: anyCase, caseDiffers: !blind && anyCase.length > 0 };
};

/** The screen as it is once the messages over it have gone. */
const uncovered = (nodes: readonly ScreenNode[]): ScreenNode[] =>
  nodes.map((node) => (node.behindMessage ? { ...node, at: node.box } : node));

/** Whether what a tap on the target would go to, were no message shown, is behind one. */
export const isBehindMessage = (nodes: readonly ScreenNode[], target: WebTarget): boolean =>
  matchesOf(uncovered(nodes), target).nodes[0]?.behindMessage === true;

/** The target nearest below the anchor, or null. */
export const belowOf = (
  nodes: readonly ScreenNode[],
  target: WebTarget,
  anchor: WebTarget,
): ScreenNode | null => {
  const top = matchesOf(nodes, anchor).nodes[0]?.box.y ?? Number.POSITIVE_INFINITY;
  const below = matchesOf(nodes, target).nodes.filter((node) => node.box.y > top);
  return below.toSorted((a, b) => a.box.y - b.box.y)[0] ?? null;
};

/** Whether the target is on screen, under the anchor when there is one, a message over it or not. */
export const isThere = (
  nodes: readonly ScreenNode[],
  target: WebTarget,
  anchor: WebTarget | null,
): boolean =>
  anchor === null
    ? matchesOf(uncovered(nodes), target).nodes.length > 0
    : belowOf(uncovered(nodes), target, anchor) !== null;

/** The switches the target labels: a row's title reads the same and is never one. */
export const switchesOf = (nodes: readonly ScreenNode[], target: WebTarget): ScreenNode[] =>
  matchesOf(
    nodes.map((node) => (node.checked === null ? { ...node, at: null } : node)),
    target,
  ).nodes.slice();

/** Every text in view, once, in screen order: what a failed step says was there instead. */
export const screenTexts = (nodes: readonly ScreenNode[]): string[] => [
  ...new Set(
    nodes
      .filter((node) => node.at !== null)
      .flatMap((node) => node.texts.map(spaced))
      .filter((text) => text !== ''),
  ),
];
