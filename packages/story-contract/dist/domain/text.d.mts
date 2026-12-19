export declare const toBytes: (text: string) => Uint8Array;
export declare const toText: (bytes: Uint8Array) => string;
export declare const sameBytes: (a: Uint8Array, b: Uint8Array) => boolean;
/** Text as a regular expression that matches it literally. */
export declare const escapeRegex: (text: string) => string;
/** Why the text is no regular expression, or null when it is one. */
export declare const regexError: (pattern: string) => string | null;
/** Lowercase ASCII words joined by dashes: the form a tag value or a group id takes. */
export declare const slugify: (text: string) => string;
/** Drops the blank lines at either end, keeping the ones inside. */
export declare const trimBlankLines: (lines: readonly string[]) => string[];
/** The named groups of the pattern's match, or null; for patterns whose groups always take part. */
export declare const namedGroups: <Name extends string>(pattern: RegExp, text: string) => Readonly<Record<Name, string>> | null;
export declare const sameStrings: (a: readonly string[], b: readonly string[]) => boolean;
/** Indented lines for an error message, at most `max` of them, then how many were left out. */
export declare const listLines: (lines: readonly string[], max?: number) => string;
