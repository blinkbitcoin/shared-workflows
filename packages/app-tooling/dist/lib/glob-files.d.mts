/** A single segment as an anchored regular expression: `*` is any run of characters but `/`. */
export declare function segmentPattern(segment: string): RegExp;
/**
 * The relative paths under `root` that match `pattern`, sorted, files and
 * directories alike. A pattern that names nothing, or a root that is not there,
 * gives an empty list.
 */
export declare function globFiles(root: string, pattern: string): string[];
