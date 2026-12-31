/*
 * The texts a story finds things on screen by, for telling which stories a changed text of the
 * app concerns: those its generated test names, and those its last recorded run looked for.
 */

const NAMED = /\b(text|iphone|tap|pattern): ("(?:[^"\\]|\\.)*")/g;
/** What stands for anything in a pattern; what is between is there as it is written. */
const WILD = /(?:\\[dDwWsSbB]|[.*+?^$|()]|\[[^\]]*\]|\{[\d,]*\})+/;
const ESCAPED = /\\([^\w\s])/g;
const LETTER = /\p{L}/u;
/** What in a pattern may stand for a word: anything, or anything but something. */
const ANY_WORD = /\.|\\[wDSW]|\[\^/;
const LISTED = /\[(?!\^)[^\]]*\]/g;
/** Held by every text, so that a story that has it is concerned by any. */
const IN_EVERY_TEXT = '';

/** The written words of a pattern; an escaped sign counts as an end, which only shortens one. */
const partsOf = (pattern: string): string[] => {
  const plain = pattern.replaceAll(ESCAPED, '|');
  const parts = plain
    .split(WILD)
    .map((part) => part.trim())
    .filter((part) => LETTER.test(part));
  if (parts.length > 0) return parts;
  return ANY_WORD.test(plain.replaceAll(LISTED, '')) ? [IN_EVERY_TEXT] : [];
};

export const textsOfTest = (test: string): string[] => [
  ...new Set(
    [...test.matchAll(NAMED)].flatMap(([, kind, quoted]) => {
      const text = JSON.parse(quoted as string) as string;
      return kind === 'pattern' ? partsOf(text) : [text];
    }),
  ),
];
