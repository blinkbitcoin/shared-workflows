import { escapeRegex } from './text.mjs';
const spaced = (text) => text.replace(/[\u00a0\u202f\u2007]/g, ' ').trim();
/**
 * Whether the element reads as the target, by Maestro's rules: a line break counts as a space
 * as well, and a pattern also stands for itself, so one with a "(" in it finds that text.
 */
const isMatch = (node, target, flags) => {
    const source = target.by === 'pattern' ? target.value : escapeRegex(spaced(target.value));
    const whole = new RegExp(`^(?:${source})$`, flags);
    const texts = node.texts.map(spaced);
    const lines = texts.map((text) => text.replaceAll('\n', ' '));
    const read = target.by === 'id' || target.by === 'flowId' ? [node.id] : [...texts, ...lines];
    const itself = (text) => target.by === 'pattern' && text === target.value;
    return read.some((text) => text !== '' && (whole.test(text) || itself(text)));
};
/** The matches in view, without the ones that only stand around another match. */
const innermost = (nodes, target, flags) => {
    const indexes = nodes.flatMap((node, index) => node.at !== null && isMatch(node, target, flags) ? [index] : []);
    const around = new Set(indexes.flatMap((index) => nodes[index].within));
    return indexes.filter((index) => !around.has(index)).map((index) => nodes[index]);
};
const tappableFirst = (nodes) => [
    ...nodes.filter((node) => node.clickable),
    ...nodes.filter((node) => !node.clickable),
];
/** Whose case never counts, so that a match says nothing of it. */
const CASE_BLIND = new Set(['pattern', 'flowId']);
/**
 * What is in view and reads as the target: in its own case, or failing that in any, but for an
 * id: one in another case is another element's.
 */
export const matchesOf = (nodes, target) => {
    const blind = CASE_BLIND.has(target.by);
    const exact = blind ? [] : innermost(nodes, target, 's');
    if (exact.length > 0 || target.by === 'id')
        return { nodes: tappableFirst(exact), caseDiffers: false };
    const anyCase = tappableFirst(innermost(nodes, target, 'is'));
    return { nodes: anyCase, caseDiffers: !blind && anyCase.length > 0 };
};
/** The screen as it is once the messages over it have gone. */
const uncovered = (nodes) => nodes.map((node) => (node.behindMessage ? { ...node, at: node.box } : node));
/** Whether what a tap on the target would go to, were no message shown, is behind one. */
export const isBehindMessage = (nodes, target) => matchesOf(uncovered(nodes), target).nodes[0]?.behindMessage === true;
/** The target nearest below the anchor, or null. */
export const belowOf = (nodes, target, anchor) => {
    const top = matchesOf(nodes, anchor).nodes[0]?.box.y ?? Number.POSITIVE_INFINITY;
    const below = matchesOf(nodes, target).nodes.filter((node) => node.box.y > top);
    return below.toSorted((a, b) => a.box.y - b.box.y)[0] ?? null;
};
/** Whether the target is on screen, under the anchor when there is one, a message over it or not. */
export const isThere = (nodes, target, anchor) => anchor === null
    ? matchesOf(uncovered(nodes), target).nodes.length > 0
    : belowOf(uncovered(nodes), target, anchor) !== null;
/** The switches the target labels: a row's title reads the same and is never one. */
export const switchesOf = (nodes, target) => matchesOf(nodes.map((node) => (node.checked === null ? { ...node, at: null } : node)), target).nodes.slice();
/** Every text in view, once, in screen order: what a failed step says was there instead. */
export const screenTexts = (nodes) => [
    ...new Set(nodes
        .filter((node) => node.at !== null)
        .flatMap((node) => node.texts.map(spaced))
        .filter((text) => text !== '')),
];
