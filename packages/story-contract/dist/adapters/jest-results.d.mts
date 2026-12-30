export type JestVerdict = {
    readonly status: 'green' | 'red' | 'skipped';
    readonly reason: string;
};
/** Each test file's verdict, by its absolute path. */
export declare const jestVerdicts: (raw: string, file: string) => ReadonlyMap<string, JestVerdict>;
