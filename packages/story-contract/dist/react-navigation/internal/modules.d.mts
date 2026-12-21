import { type t } from './ast.mts';
/** The text of a repository file by its path from the root, or null when there is none. */
export type SourceReader = (file: string) => string | null;
export type Modules = {
    /** The module as a tree, or null when it is not one that is read. */
    treeOf(file: string): t.File | null;
    /** The module a specifier names from a module, or null for a package or what is not read. */
    resolve(from: string, specifier: string): string | null;
    /** The modules a module (one that is read) imports, its type-only imports aside, in order. */
    importsOf(file: string): readonly string[];
    /** The module a component a module (one that is read) names comes from, wrappers followed. */
    componentOf(file: string, name: string, depth?: number): string | null;
};
export declare const moduleGraph: (read: SourceReader) => Modules;
/** How many imports away each module is from the start, the start at 0. */
export declare const importDistances: (modules: Modules, start: string) => Map<string, number>;
