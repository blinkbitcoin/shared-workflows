export declare const TSCONFIG = "tsconfig.json";
/** What is read of an app's tsconfig.json. */
export interface Tsconfig {
    compilerOptions?: {
        baseUrl?: string;
        paths?: Record<string, string | string[]>;
        [option: string]: unknown;
    };
    [key: string]: unknown;
}
/** JSON with comments and trailing commas, as TypeScript reads a tsconfig, parsed. */
export declare function parseTsconfig(text: string): Tsconfig;
/** Each step TypeScript 7 needs in the tsconfig.json at `root`, one line each; none when there is no file. */
export declare function tsconfigManual(root: string, io: {
    read: (file: string) => string | null;
}): string[];
