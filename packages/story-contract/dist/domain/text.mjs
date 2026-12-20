const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });
export const toBytes = (text) => encoder.encode(text);
export const toText = (bytes) => decoder.decode(bytes);
export const sameBytes = (a, b) => a.length === b.length && a.every((byte, index) => byte === b[index]);
/** Text as a regular expression that matches it literally. */
export const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Why the text is no regular expression, or null when it is one. */
export const regexError = (pattern) => {
    try {
        void new RegExp(pattern);
        return null;
    }
    catch (error) {
        return error.message;
    }
};
/** Lowercase ASCII words joined by dashes: the form a tag value or a group id takes. */
export const slugify = (text) => text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
/** Drops the blank lines at either end, keeping the ones inside. */
export const trimBlankLines = (lines) => {
    const first = lines.findIndex((line) => line.trim() !== '');
    const last = lines.findLastIndex((line) => line.trim() !== '');
    return first === -1 ? [] : lines.slice(first, last + 1);
};
/** The named groups of the pattern's match, or null; for patterns whose groups always take part. */
export const namedGroups = (pattern, text) => pattern.exec(text)?.groups ?? null;
export const sameStrings = (a, b) => a.length === b.length && a.every((item, index) => item === b[index]);
/** Indented lines for an error message, at most `max` of them, then how many were left out. */
export const listLines = (lines, max = 20) => {
    const more = lines.length > max ? [`… and ${lines.length - max} more`] : [];
    return [...lines.slice(0, max), ...more].map((line) => `  ${line}`).join('\n');
};
