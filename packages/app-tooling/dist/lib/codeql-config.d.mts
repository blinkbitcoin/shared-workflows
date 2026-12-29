/**
 * The items of the top-level YAML list `key` in `text`, with trailing comments,
 * blanks and one pair of surrounding quotes stripped. Scoped to that key's block on purpose: an unscoped
 * search for `- codeql/...` would also match such a line in a comment, in
 * another key's list, or in prose.
 */
export declare function yamlList(text: string, key: string): string[];
/**
 * The defaults with `appText` merged over them, as YAML text. `appText` null is
 * a repository with no file of its own: the defaults alone. `source` names the
 * repository's file in an error.
 */
export declare function mergeConfig(defaultsText: string, appText: string | null | undefined, source?: string): string;
