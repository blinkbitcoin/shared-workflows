/** The plain paths an `include`, `-include` or `sinclude` line names, or null for any other line. */
export declare function includedPaths(line: string): string[] | null;
/**
 * The text of the Makefile at `file` with every include expanded in place, or
 * null when `read(file)` is null. Includes resolve against `root`, the
 * directory make runs in, as make resolves them; each file is read once, so an
 * include cycle ends.
 */
export declare function expandIncludes(file: string, read: (file: string) => string | null, root?: string, seen?: Set<string>): string | null;
export interface DocumentedTarget {
    target: string;
    description: string;
}
/** The `##`-documented targets of a Makefile's text, as `[{ target, description }]`, in file order. */
export declare function documentedTargets(text: string): DocumentedTarget[];
