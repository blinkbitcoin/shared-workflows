export declare const globToRegExp: (glob: string) => RegExp;
/** The folders before a glob's first wildcard: where to look for what it matches. */
export declare const globBase: (glob: string) => string;
export type Scope = {
    readonly include: readonly string[];
    readonly exclude: readonly string[];
};
/** Whether a path, relative to the scope's root, is one the scope counts. */
export declare const scopeMatcher: ({ include, exclude }: Scope) => ((file: string) => boolean);
