/** A module a definition may use names from, by its specifier from the proposal's directory. */
export type ImportSource = {
    readonly specifier: string;
    readonly names: readonly string[];
};
/** The code without the content of its string literals, so text is never taken for code. */
export declare const withoutStrings: (code: string) => string;
/** One import line per source for the names the definitions use; the first source wins a name. */
export declare const importLines: (sources: readonly ImportSource[], definitions: readonly string[]) => string[];
/** Lines of the module, 1-based, that hold each definition: where a type error points. */
export type LineRange = {
    readonly first: number;
    readonly last: number;
};
export type AssembledModule = {
    readonly text: string;
    readonly ranges: readonly LineRange[];
};
export type ModuleParts = {
    readonly header: readonly string[];
    readonly sources: readonly ImportSource[];
    readonly definitions: readonly string[];
};
export declare const assembleModule: ({ header, sources, definitions }: ModuleParts) => AssembledModule;
export type TestParts = {
    readonly batch: string;
    /** Specifiers from the test's directory: the testing helpers, the app strings and map, the module. */
    readonly testing: string;
    readonly strings: string | null;
    readonly appMap: string | null;
    readonly module: string;
    /** Each example line, its actions, and the namespace it resolves in. */
    readonly cases: readonly (readonly [string, unknown, string | null])[];
};
/** The test: every example line resolves, through the step tester, to its actions. */
export declare const assembleTest: (parts: TestParts) => string;
export type Relocation = {
    readonly from: string;
    readonly to: string;
    /** Files moving along with it, old path to new, so an import of one follows it. */
    readonly moved: ReadonlyMap<string, string>;
};
/** The module's relative imports rewritten to name the same files from another directory. */
export declare const relocateImports: (text: string, { from, to, moved }: Relocation) => string;
/** Why a definition may not be loaded, or null when it is one plain DSL call. */
export declare const definitionProblem: (definition: string) => string | null;
