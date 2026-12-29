/** The plain paths an `include`, `-include` or `sinclude` line names, or null for any other line. */
export declare function includedPaths(line: any): string[] | null;
/**
 * The text of the Makefile at `file` with every include expanded in place, or
 * null when `read(file)` is null. Includes resolve against `root`, the
 * directory make runs in, as make resolves them; each file is read once, so an
 * include cycle ends.
 */
export declare function expandIncludes(file: any, read: any, root?: string, seen?: Set<unknown>): any;
/** The `##`-documented targets of a Makefile's text, as `[{ target, description }]`, in file order. */
export declare function documentedTargets(text: any): {
    target: any;
    description: any;
}[];
