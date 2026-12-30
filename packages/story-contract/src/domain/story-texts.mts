/*
 * The texts a generated story test finds things on screen by, for telling which stories a
 * changed text of the app concerns.
 */

const NAMED = /\b(text|iphone|tap|pattern): ("(?:[^"\\]|\\.)*")/g;
/** What stands for anything in a pattern; what is between is there as it is written. */
const WILD = /(?:\\[dDwWsSbB]|[.*+?^$|()]|\[[^\]]*\]|\{[\d,]*\})+/;
const ESCAPED = /\\([^\w\s])/g;
/** A shorter piece of a pattern is in every other text. */
const TELLING = 3;

/** The written parts of a pattern; an escaped sign counts as an end, which only shortens one. */
const partsOf = (pattern: string): string[] =>
  pattern
    .replaceAll(ESCAPED, '.')
    .split(WILD)
    .map((part) => part.trim())
    .filter((part) => part.length >= TELLING);

export const textsOfTest = (test: string): string[] => [
  ...new Set(
    [...test.matchAll(NAMED)].flatMap(([, kind, quoted]) => {
      const text = JSON.parse(quoted as string) as string;
      return kind === 'pattern' ? partsOf(text) : [text];
    }),
  ),
];
