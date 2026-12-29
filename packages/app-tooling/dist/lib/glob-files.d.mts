/** A single segment as an anchored regular expression: `*` is any run of characters but `/`. */
export declare function segmentPattern(segment: any): RegExp;
/**
 * The relative paths under `root` that match `pattern`, sorted, files and
 * directories alike. A pattern that names nothing, or a root that is not there,
 * gives an empty list.
 */
export declare function globFiles(root: any, pattern: any): unknown[];
